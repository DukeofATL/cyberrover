import { API_LIMITS } from "./env";
import { BYPASS_VIA, dayById, hasBypass, legRange, planTrip, type ChoiceDayId, type PlanInput, type RouteId, type TripPlan } from "../engine";
import { SCENARIOS } from "../engine/model";
import { chargerConfidence, type ChargerReport } from "./chargers";
import { buildCorridor, type CorridorReport } from "./corridor";
import { decisionDeadlines, type DecisionReport } from "./decisions";
import { setManualEta } from "./eta";
import type { Fetcher } from "./http";
import { chainsForPlan, legId, legRecord, nodePoint, optionChain } from "./graph";
import { composeAdjustments, resolveLivePlan } from "./resolve";
import { formatOffsetISO, tripInstant } from "./time";
import { fetchTraffic, type TrafficLegQuery, type TrafficReport } from "./tomtom";
import type { LatLon } from "./types";

const CHOICE_DAYS: ChoiceDayId[] = ["WED", "THU", "MON", "TUE"];

/** The leg the engine actually drives on this route (the bypass version when there is one). */
function routedLeg(id: string, input: PlanInput) {
  return legRecord(id, input.route ?? "I95", input.model === "ROVER");
}

/** Live minutes on both NYC routes for one leg, from the same traffic call. */
export interface RouteCompare {
  legId: string;
  dayId: "FRI" | "MON";
  bypassMinutes: number | null;
  i95Minutes: number | null;
  /** Positive means the Tappan Zee bypass is faster. */
  bypassSavesMinutes: number | null;
}

export const I95_SUFFIX = "@I95";

export interface LivePlanResult {
  plan: TripPlan;
  routeCompare: RouteCompare[];
  baseline: TripPlan;
  traffic: TrafficReport | null;
  corridor: CorridorReport | null;
  chargers: ChargerReport;
  decisions: DecisionReport;
  manualEta: Record<string, number>;
  limitations: string[];
}

export interface LiveDeps {
  fetcher?: Fetcher;
  tomtomKey?: string;
}

interface ScheduledLeg {
  id: string;
  fromId: string;
  toId: string;
  departAbs: number;
  plannedMinutes: number;
}

function schedule(input: PlanInput, plan: TripPlan): ScheduledLeg[] {
  const chains = chainsForPlan(input);
  const out: ScheduledLeg[] = [];
  for (const day of plan.days) {
    const chain = chains[day.id];
    let cursor = day.departAbs;
    for (let i = 0; i < chain.length - 1; i += 1) {
      const id = legId(chain[i], chain[i + 1]);
      const record = routedLeg(id, input);
      const planned = record ? legRange(record).likely : 0;
      out.push({ id, fromId: chain[i], toId: chain[i + 1], departAbs: cursor, plannedMinutes: planned });
      cursor += planned;
      if (day.id === "THU" && i === 0) cursor += day.florenceBlockMinutes;
    }
  }
  return out;
}

function choiceSchedule(input: PlanInput, plan: TripPlan, selected: ScheduledLeg[]): ScheduledLeg[] {
  const extra: ScheduledLeg[] = [];
  const known = new Set(selected.map((leg) => leg.id));
  for (const dayId of CHOICE_DAYS) {
    const day = dayById(plan, dayId);
    for (const letter of ["B", "C"] as const) {
      const chain = optionChain(dayId, letter, input);
      let cursor = day.departAbs;
      for (let i = 0; i < chain.length - 1; i += 1) {
        const id = legId(chain[i], chain[i + 1]);
        const record = routedLeg(id, input);
        const planned = record ? legRange(record).likely : 0;
        if (!known.has(id)) {
          known.add(id);
          extra.push({ id, fromId: chain[i], toId: chain[i + 1], departAbs: cursor, plannedMinutes: planned });
        }
        cursor += planned;
        if (dayId === "THU" && chain[i + 1] === "FLORENCE") cursor += day.florenceBlockMinutes;
      }
    }
  }
  return extra;
}

function queryFor(leg: ScheduledLeg, route: RouteId | undefined): TrafficLegQuery {
  const viaBridge = route === "BYPASS" && hasBypass(leg.id);
  return {
    id: leg.id,
    from: nodePoint(leg.fromId),
    to: nodePoint(leg.toId),
    departAt: formatOffsetISO(tripInstant(leg.departAbs)),
    ...(viaBridge ? { waypoints: [{ lat: BYPASS_VIA.lat, lon: BYPASS_VIA.lon }] } : {}),
  };
}

export async function buildLivePlan(
  input: PlanInput,
  manualEta: Record<string, number> = {},
  deps?: LiveDeps,
): Promise<LivePlanResult> {
  const baseline = planTrip(input);
  const selected = schedule(input, baseline);
  const queried = [...selected, ...choiceSchedule(input, baseline, selected)];
  // On the bypass, also price the selected Friday and Monday legs on I-95 so the app can show the saving.
  const compareLegs =
    input.route === "BYPASS"
      ? selected.filter((leg) => hasBypass(leg.id)).map((leg) => ({ ...leg, id: leg.id + I95_SUFFIX }))
      : [];
  // API_LIMITS are notes for whoever maintains Rover; Kat gets plain notes built at the end.
  const limitations: string[] = [];
  let traffic: TrafficReport | null = null;
  try {
    traffic = await fetchTraffic(
      [
        ...queried.map((leg) => queryFor(leg, input.route)),
        ...compareLegs.map((leg) => queryFor(leg, "I95")),
      ],
      { fetcher: deps?.fetcher, key: deps?.tomtomKey },
    );
    if (traffic.errors.length > 0) {
      limitations.push(...traffic.errors.map((error) => `${error.legId}: ${error.message}`));
    }
  } catch (error) {
    limitations.push(error instanceof Error ? error.message : String(error));
  }

  const byId = new Map((traffic?.legs ?? []).map((leg) => [leg.id, leg]));
  const polylines: Record<string, LatLon[]> = {};
  for (const leg of traffic?.legs ?? []) {
    if (!leg.error && leg.polyline.length >= 2) polylines[leg.id] = leg.polyline;
  }

  const corridorLegs = selected.map((leg) => {
    const live = byId.get(leg.id);
    const points = live && !live.error && live.polyline.length >= 2 ? live.polyline : [nodePoint(leg.fromId), nodePoint(leg.toId)];
    const duration = live && !live.error && live.liveMinutes > 0 ? live.liveMinutes : leg.plannedMinutes;
    return {
      id: leg.id,
      points,
      departAt: formatOffsetISO(tripInstant(leg.departAbs)),
      durationMinutes: duration,
      miles: routedLeg(leg.id, input)?.miles,
    };
  });

  let corridor: CorridorReport | null = null;
  try {
    corridor = await buildCorridor(corridorLegs, {
      fetcher: deps?.fetcher,
      baselineEff: SCENARIOS[input.scenario].eff,
    });
    limitations.push(...corridor.limitations);
  } catch (error) {
    limitations.push(error instanceof Error ? error.message : String(error));
  }

  const effects = new Map((corridor?.effects ?? []).map((effect) => [effect.legId, effect]));
  const adjustments = composeAdjustments(
    selected.map((leg) => {
      const live = byId.get(leg.id);
      return {
        legId: leg.id,
        plannedMinutes: leg.plannedMinutes,
        liveMinutes: live && !live.error ? live.liveMinutes : undefined,
        manualMinutes: manualEta[leg.id],
        effect: effects.get(leg.id),
      };
    }),
  );
  const plan = resolveLivePlan(input, adjustments);
  const legMinutes = Object.fromEntries(adjustments.map((leg) => [leg.legId, leg.minutes]));
  const minutesOf = (id: string): number | null => {
    const leg = byId.get(id);
    return leg && !leg.error && leg.liveMinutes > 0 ? leg.liveMinutes : null;
  };
  const routeCompare: RouteCompare[] = compareLegs.map((leg) => {
    const legIdBase = leg.id.slice(0, -I95_SUFFIX.length);
    const bypassMinutes = minutesOf(legIdBase);
    const i95Minutes = minutesOf(leg.id);
    return {
      legId: legIdBase,
      dayId: legIdBase.endsWith(">DEST") ? "FRI" : "MON",
      bypassMinutes,
      i95Minutes,
      bypassSavesMinutes: bypassMinutes != null && i95Minutes != null ? i95Minutes - bypassMinutes : null,
    };
  });
  // In a dead zone nothing comes back. Fail so the cache keeps the last real snapshot,
  // unless typed Tesla minutes give this result something real to show.
  const anyTraffic = (traffic?.legs ?? []).some((leg) => Number.isFinite(leg.liveMinutes) && leg.liveMinutes > 0);
  const anyWeather = (corridor?.samples ?? []).some((sample) => sample.tempF != null);
  // A 4xx means a server answered (bad key, wrong referer); that is worth showing, not hiding.
  const serverAnswered = (traffic?.errors ?? []).some((error) => /HTTP 4\d\d|referer/i.test(error.message));
  if (!anyTraffic && !anyWeather && !serverAnswered && Object.keys(manualEta).length === 0) {
    throw new Error("No live data reached the phone");
  }
  // The full road lines are only needed above; keeping tens of thousands of points in the app's state slows the phone.
  const lightTraffic: TrafficReport | null = traffic
    ? {
        ...traffic,
        legs: traffic.legs.map((leg) =>
          leg.polyline.length > 2 ? { ...leg, polyline: [leg.polyline[0], leg.polyline[leg.polyline.length - 1]] } : leg,
        ),
      }
    : null;
  return {
    plan,
    routeCompare,
    baseline,
    traffic: lightTraffic,
    corridor,
    chargers: chargerConfidence(plan),
    decisions: decisionDeadlines(input, plan, { polylines, legMinutes }),
    manualEta,
    limitations: userNotes(limitations),
  };
}

export { setManualEta };

export function liveMinutesByLeg(traffic: TrafficReport | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const leg of traffic?.legs ?? []) {
    if (!leg.error && leg.liveMinutes > 0) out[leg.id] = leg.liveMinutes;
  }
  return out;
}

const DAY_WORDS = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function dayWords(key: string): string {
  return DAY_WORDS.format(new Date(`${key}T12:00:00Z`));
}

/**
 * Turn raw fetch notes into a few lines Kat can read: one line for days the forecast doesn't reach yet,
 * one for legs without live traffic, and any other message once.
 */
export function userNotes(raw: string[]): string[] {
  const missingDays = new Set<string>();
  const trafficLegs = new Set<string>();
  const other: string[] = [];
  for (const line of raw) {
    const forecast = /^No hourly forecast for (\d{4}-\d{2}-\d{2})/.exec(line);
    if (forecast) {
      missingDays.add(forecast[1]);
      continue;
    }
    const leg = /^([^\s:>]+>[^\s:]+): /.exec(line);
    if (leg) {
      trafficLegs.add(leg[1]);
      continue;
    }
    // Maintainer notes from older saved data never reach Kat.
    if ((API_LIMITS as readonly string[]).includes(line)) continue;
    if (!other.includes(line)) other.push(line);
  }
  const notes: string[] = [];
  if (missingDays.size > 0) {
    const days = [...missingDays].sort();
    const span = days.length === 1 ? dayWords(days[0]) : `${dayWords(days[0])} to ${dayWords(days[days.length - 1])}`;
    notes.push(`No road forecast yet for ${span}. Forecasts reach about two weeks out, so these fill in as the day gets closer.`);
  }
  if (trafficLegs.size > 0) {
    notes.push(
      `Live traffic didn't load for ${trafficLegs.size} ${trafficLegs.size === 1 ? "leg" : "legs"}, so ${trafficLegs.size === 1 ? "it uses" : "they use"} typical drive times.`,
    );
  }
  return [...notes, ...other.slice(0, 3)];
}
