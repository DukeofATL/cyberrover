import { SETUP_MIN } from "../engine/afterwork";
import type { ExtraStop } from "../engine/model";
import { inShownOrder, shownLetter } from "./letters";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTruck } from "../truck/useTruck";
import { familyLink, postEta } from "../truck/client";
import { useStalls } from "../truck/stalls";
import { agoWords, chargeAhead, freshReading, truckParts } from "../truck/charge";
import {
  LIMIT_HOURS,
  SHORT_PLACE,
  dayById,
  formatClock,
  formatHoursUnit,
  planTrip,
  withChoice,
  type ChoiceDayId,
  type Letter,
  type DayId,
  type PlanInput,
  type TripOdds,
  type TripPlan,
  dayScenario,
  DAY_ORDER,
} from "../engine";
import { useStopWeather } from "../conditions/hooks";
import type { LivePlanResult } from "../conditions/live";
import type { StopForecast } from "../conditions/weather";
import { decisionDeadlines, type DecisionDeadline } from "../conditions/decisions";
import { mergeBands } from "../conditions/corridor";
import { chainsForPlan, legId, maybeNode } from "../conditions/graph";
import { formatOffsetISO, tripAbs, tripInstant } from "../conditions/time";
import { daySchedule, scheduleFlags, scheduleTone, type CareBadge, type DaySchedule, type ScheduleStop } from "../rover/schedule";
import { chargeMinutes } from "../engine/soc";
import { gapWords, workRisk, type TrackReading } from "../rover/tracking";
import { BREAK_MIN, type BreakSuggestion } from "../rover/breaks";
import { leaveBy, type LeaveBy } from "../rover/leaveby";
import { orderAhead, orderLinkFor, type OrderAhead, type OrderLink } from "../rover/orderahead";
import { pushOnCall, type PushOn } from "../rover/pushon";
import { countWords, dayRecap, gapPhrase, hoursWords, recapText, type DayRecap } from "../rover/recap";
import { readLog } from "../rover/log";
import { deadlineKind, deadlineText } from "../rover/deadlines";
import { foodAt, pickOpen, placesFor, type OpenState, type Place } from "../rover/places";
import { mapsUrl, nearbyUrl, shareText, spotText, type Spot } from "./links";
import { Battery, Glyph, Icon, SOL, StatusPill, type IconName, type Tone } from "./parts";
import { BatteryRoute, lowestWords, shortStop, socPct, townOf } from "./BatteryRoute";
import type { GpsState } from "./useDevice";

const JACKET_WORDS = { none: "No jacket", light: "Light layer", jacket: "Jacket", heavy: "Heavy coat" } as const;
const SEVERITY_TONE: Record<string, Tone> = { none: "ok", minor: "ok", moderate: "warn", severe: "fail" };

export function cleanName(name: string): string {
  const home = /^Home \((.*)\)$/.exec(name);
  return (home ? home[1] : name).replace(/\s*\(live work stop\)/, "").replace(/ – .*$/, "");
}

/** "10:44" and "PM", for the big clocks. */
export function clockParts(abs: number): { t: string; ap: string } {
  const [t, ap] = formatClock(abs).split(" ");
  return { t, ap: ap ?? "" };
}

function shortClock(abs: number): string {
  return clockParts(abs).t;
}

/** Plain words for a decision on a tile: "Daytona?" over "Last call 9:06 PM". */
export function decisionTile(d: DecisionDeadline): { big: string; small: string } {
  const place = (letter: "A" | "B" | "C") => SHORT_PLACE[d.dayId as ChoiceDayId]?.[letter] ?? letter;
  const kind = deadlineKind(d);
  if (kind === "pass") return { big: `${place(d.letter)}?`, small: `Last call ${d.clock}` };
  if (kind === "split") return { big: `${place("B")} or ${place("C")}?`, small: `Choose by ${d.clock}` };
  return { big: `${place("B")} or ${place("C")}?`, small: "Choose before you leave" };
}

const ANSWERED_KEY = "cyberrover-decided-v1";

/** One decision, the same across reloads: the day, what kind of call it is, and the option it's about. */
function decisionKey(d: DecisionDeadline): string {
  return `${d.dayId}|${deadlineKind(d)}|${d.letter}`;
}

/** Decisions Kat has answered, with the pick she answered with. A changed pick brings the question back. */
function readAnswered(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ANSWERED_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function saveAnswered(map: Record<string, string>): void {
  try {
    localStorage.setItem(ANSWERED_KEY, JSON.stringify(map));
  } catch {
    // Storage can be full or blocked; the answer still holds until the page reloads.
  }
}

/** The options a decision tile offers: keep the pick or switch, or B against C where the call is between those two. */
function decisionChoices(d: DecisionDeadline, picked: Letter | undefined): Letter[] {
  if (deadlineKind(d) === "pass") return picked && picked !== d.letter ? [picked, d.letter] : [d.letter];
  if (picked === "B") return ["B", "C"];
  if (picked === "C") return ["C", "B"];
  return ["B", "C"];
}

export interface TonightTarget {
  /** Charge to this tonight, 0–1. */
  target: number;
  /** What the next day's deadline is: Thursday's LIVE start, or just "arrives". */
  what: string;
  /** Clock at the deadline stop with the target charge. */
  atAbs: number;
  /** One step lower, and whether it misses. */
  lower: { soc: number; atAbs: number; late: boolean } | null;
  deadlineAbs: number | null;
  /** The next day's planned departure. */
  departAbs: number;
  /** Even a full charge doesn't leave half an hour before the deadline: leave earlier. */
  short: boolean;
}

/**
 * How full to charge tonight for tomorrow: the lowest charge that gets to Thursday's LIVE at least 30 minutes early,
 * or on other days the lowest charge that arrives within ten minutes of leaving full. Tried from 50% to 100%.
 */
export function tonightTarget(input: PlanInput, dayId: DayId): TonightTarget | null {
  const next = DAY_ORDER[DAY_ORDER.indexOf(dayId) + 1];
  if (!next) return null;
  const run = (soc: number) => {
    const inp: PlanInput = { ...input, startSocByDay: { ...(input.startSocByDay ?? {}), [next]: soc }, liveAnchor: undefined };
    const sched = daySchedule(planTrip(inp), inp, next);
    const work = sched.stops.find((stop) => stop.kind === "work");
    return { sched, work };
  };
  const levels = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
  const full = run(1);
  const deadline = full.work && full.sched.day.workArrive?.windowStart != null ? full.sched.day.workArrive.windowStart : null;
  const clockAt = (r: ReturnType<typeof run>) => (deadline != null && r.work ? r.work.arriveAbs : r.sched.stops[r.sched.stops.length - 1].arriveAbs);
  const fullAt = clockAt(full);
  // A real buffer before LIVE: half an hour for a diaper change, a line at the charger or traffic.
  const ok = (at: number) => (deadline != null ? at <= deadline - 30 : at <= fullAt + 10);
  const results = levels.map((soc) => ({ soc, r: soc === 1 ? full : run(soc) }));
  const fits = results.find((x) => ok(clockAt(x.r)));
  const pick = fits ?? results[results.length - 1];
  const i = results.indexOf(pick);
  const below = i > 0 ? results[i - 1] : null;
  return {
    target: pick.soc,
    what: deadline != null && full.work ? `${cleanName(full.work.name)} for LIVE` : cleanName(full.sched.stops[full.sched.stops.length - 1].name),
    atAbs: clockAt(pick.r),
    lower: below ? { soc: below.soc, atAbs: clockAt(below.r), late: deadline != null ? clockAt(below.r) > deadline : true } : null,
    deadlineAbs: deadline,
    departAbs: full.sched.day.departAbs,
    short: fits == null,
  };
}

/** Miles along the day at a planned clock. */
function mileAtAbs(schedule: DaySchedule, abs: number): number {
  return plannedFraction(schedule, abs) * schedule.totalMiles;
}

function hotelPhone(stop: ScheduleStop): { name: string; phone: string } | null {
  const node = maybeNode(stop.nodeId);
  return node?.type === "hotel" && node.phone ? { name: node.name, phone: node.phone } : null;
}

const LETTERS = ["A", "B", "C"] as const;

/** The night's three hotels, with the plan's pick marked. A tap switches the plan, and Undo puts it back. */
function HotelPicks(props: { input: PlanInput; dayId: ChoiceDayId; pickedArrive: number; onPick: (day: ChoiceDayId, letter: Letter) => void }) {
  const { input, dayId } = props;
  const picked = input.selections[dayId];
  const [before, setBefore] = useState<{ day: ChoiceDayId; letter: Letter } | null>(null);
  const rows = useMemo(
    () =>
      LETTERS.map((letter) => {
        const day = dayById(planTrip(withChoice(input, dayId, letter)), dayId);
        return { letter, day };
      }),
    [input, dayId],
  );
  const undo = before && before.day === dayId && before.letter !== picked ? before.letter : null;
  return (
    <section className="panel" aria-label="Tonight's hotel">
      <span className="label">Where tonight ends · tap to switch</span>
      {inShownOrder(dayId, rows).map((r) => {
        const isPicked = r.letter === picked;
        const arriveAbs = isPicked ? props.pickedArrive : r.day.arriveAbs.likely;
        return (
          <button
            key={r.letter}
            className={`opt compact ${isPicked ? "picked sel" : ""}`}
            aria-pressed={isPicked}
            onClick={() => {
              if (isPicked) return;
              setBefore((b) => (b && b.day === dayId ? b : { day: dayId, letter: picked }));
              props.onPick(dayId, r.letter);
            }}
          >
            <span className="letter">{shownLetter(dayId, r.letter)}</span>
            <span>
              <span className="name">
                {r.day.placeholder ? `${SHORT_PLACE[dayId][r.letter]}, hotel not booked` : cleanName(r.day.toName)}
                {isPicked && <span className="opt-now">PLAN</span>}
              </span>
              <span className="facts">
                {SHORT_PLACE[dayId][r.letter]} · Arrive <b>{formatClock(arriveAbs)}</b> · {formatHoursUnit(r.day.driveHours.likely)} driving
              </span>
            </span>
          </button>
        );
      })}
      {undo && (
        <div className="confirm-bar applied">
          <span className="grow sub">Switched to {SHORT_PLACE[dayId][picked]}.</span>
          <button
            className="btn ghost"
            onClick={() => {
              props.onPick(dayId, undo);
              setBefore(null);
            }}
          >
            Undo, back to {SHORT_PLACE[dayId][undo]}
          </button>
        </div>
      )}
    </section>
  );
}

function tel(phone: string): string {
  return `tel:+1${phone.replace(/\D/g, "")}`;
}

export function Today(props: {
  plan: TripPlan;
  baseline: TripPlan;
  input: PlanInput;
  dayId: DayId;
  schedule: DaySchedule;
  odds: TripOdds;
  live: LivePlanResult | null;
  manualEta: Record<string, number>;
  setManualEta: (legId: string, minutes: number | null) => void;
  gps: GpsState & { start: () => void; stop: () => void };
  /** Where the position comes from: the phone, or the truck when the phone has none. */
  fixSource: "gps" | "truck" | null;
  reading: TrackReading | null;
  /** The day tracking is reading, when it isn't this one. */
  trackingOther: DayId | null;
  nowAbs: number;
  onChecklist: () => void;
  onDrive: () => void;
  onOptions?: () => void;
  /** Switches the night's hotel, the same as a pick on Options. */
  onPick?: (day: ChoiceDayId, letter: Letter) => void;
  /** What Rover took from the truck for this plan, in words. */
  truthNotes?: string[];
  /** Adds a stop the plan didn't have, at the truck's mile now. */
  onAddStop?: (stop: Omit<ExtraStop, "id">) => void;
  onRemoveStop?: (id: string) => void;
}) {
  const { plan, baseline, input, dayId, schedule, odds, live, gps, reading } = props;
  const day = plan.days.find((d) => d.id === dayId)!;
  const base = baseline.days.find((d) => d.id === dayId)!;
  const tone = scheduleTone(schedule);
  const { flags: dayFlags, fieldMoved } = scheduleFlags(schedule);
  const dayOdds = odds.days[dayId];
  const last = schedule.stops[schedule.stops.length - 1];
  const tracked = reading?.onRoute ? reading : null;
  const arrive = tracked ? tracked.projectedArriveAbs : last.arriveAbs;
  const shift = arrive - last.arriveAbs;
  const offRoute = gps.on && reading != null && !reading.onRoute;
  const risk = dayId === "THU" && !offRoute ? workRisk(schedule, reading) : null;
  const rawShift = tracked ? tracked.rawGapMinutes : 0;
  const workStop = schedule.stops.find((stop) => stop.kind === "work");
  const beforeWork = tracked != null && workStop != null && tracked.mile < workStop.mile;
  const span = (minutes: number) => {
    const m = Math.round(Math.abs(minutes));
    return m >= 90 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m} min`;
  };
  /** A stop's clock, moved by tracking when it's still ahead. */
  const timeOf = (stop: ScheduleStop) =>
    stop.arriveAbs +
    (tracked && stop.mile > tracked.mile ? (stop.kind === "arrive" ? shift : stop.mile <= (workStop?.mile ?? Infinity) ? rawShift : shift) : 0);
  const breakTime = (brk: BreakSuggestion) => brk.atAbs + (tracked && brk.mile > tracked.mile ? shift : 0);

  // Decisions: only deadlines Kat can still act on: at least 15 minutes before arrival, not yet past on the clock or
  // on the road, and not already answered with the pick that's still the plan.
  const [answered, setAnswered] = useState<Record<string, string>>(() => readAnswered());
  const [decisionUndo, setDecisionUndo] = useState<{ day: ChoiceDayId; from: Letter; to: Letter } | null>(null);
  const nowMinute = Math.floor(props.nowAbs);
  const trackedMile = tracked ? tracked.mile : null;
  const decisions = useMemo(() => {
    const report = live?.decisions ?? decisionDeadlines(input, plan);
    return {
      deadlines: report.deadlines
        .filter((d) => d.dayId === dayId && d.atAbs <= day.arriveAbs.likely - 15)
        .filter((d) => d.atAbs > nowMinute && (trackedMile == null || mileAtAbs(schedule, d.atAbs) > trackedMile))
        .filter((d) => answered[decisionKey(d)] !== input.selections[d.dayId])
        .flatMap((d) => {
          const text = deadlineText(d, input.selections[d.dayId]);
          return text ? [{ ...d, text }] : [];
        }),
      late: report.lateArrivals.filter((l) => l.dayId === dayId),
    };
  }, [live, input, plan, dayId, day.arriveAbs.likely, nowMinute, trackedMile, schedule, answered]);
  // Tonight's charge, sized for tomorrow (Thursday's LIVE start, or just not slowing the next day down).
  const lastStop = schedule.stops[schedule.stops.length - 1];
  const tonight = useMemo(() => (lastStop.overnight ? tonightTarget(input, dayId) : null), [input, dayId, lastStop.overnight]);
  const answerDecision = (d: DecisionDeadline, choice: Letter) => {
    const day = d.dayId as ChoiceDayId;
    const picked = input.selections[day];
    if (choice !== picked && props.onPick) {
      setDecisionUndo({ day, from: picked, to: choice });
      props.onPick(day, choice);
    }
    const next = { ...answered, [decisionKey(d)]: choice };
    setAnswered(next);
    saveAnswered(next);
  };
  const compare = live?.routeCompare.find((row) => row.dayId === dayId) ?? null;

  // Road weather for this day's legs, and alerts that overlap the day.
  const chain = chainsForPlan(input)[dayId];
  const dayLegIds = chain.slice(0, -1).map((from, i) => legId(from, chain[i + 1]));
  const legKey = dayLegIds.join();
  const bands = useMemo(
    () => mergeBands((live?.corridor?.samples ?? []).filter((sample) => dayLegIds.includes(sample.legId) && sample.condition !== "Unknown")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, legKey],
  );
  // Road weather is about the road ahead: drop stretches already driven (ten minutes of slack for a late fix).
  const nowMs = tripInstant(props.nowAbs).getTime();
  const aheadBands = bands.filter((band) => Date.parse(band.endTime) >= nowMs - 10 * 60_000);
  const dayStart = tripInstant(day.departAbs).getTime();
  const dayEnd = tripInstant(day.arriveAbs.worst).getTime();
  const alerts = (live?.corridor?.alerts ?? []).filter((alert) => {
    // Saved data from before the fetch-time filter can still hold NWS test messages.
    if (alert.event === "Test Message") return false;
    // Coastal and marine alerts come back for the coastal counties I-95 runs through, but none of them touch the road.
    if (/beach|rip current|surf|coastal|marine|small craft|gale|tide|lakeshore/i.test(alert.event)) return false;
    const onset = alert.onset ? Date.parse(alert.onset) : -Infinity;
    const ends = alert.ends ? Date.parse(alert.ends) : Infinity;
    return onset <= dayEnd && ends >= dayStart;
  });

  const weatherStops = useMemo(
    () =>
      schedule.stops
        .filter((stop) => stop.point)
        .map((stop) => ({
          id: stop.id,
          name: stop.name,
          lat: stop.point!.lat,
          lon: stop.point!.lon,
          eta: formatOffsetISO(tripInstant(stop.kind === "depart" ? stop.departAbs : stop.arriveAbs)),
        })),
    [schedule],
  );
  const adultWx = useStopWeather(weatherStops);
  const babyWx = useStopWeather(weatherStops, { baby: true });
  const wxById = new Map((adultWx.data?.stops ?? []).map((s) => [s.id, s]));
  const babyById = new Map((babyWx.data?.stops ?? []).map((s) => [s.id, s]));

  // The next stop opens by itself, and so does every charging stop; the rest stay one line until tapped.
  const nextId =
    schedule.stops.find((stop) => stop.kind !== "depart" && (tracked ? stop.mile > tracked.mile + 0.5 : stop.arriveAbs >= props.nowAbs))?.id ??
    schedule.stops[1]?.id;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Charging stops and the work stop always open, so their food, coffee and care plans are in view without a tap.
  const isOpen = (id: string) =>
    open[id] ?? (id === nextId || schedule.stops.some((stop) => stop.id === id && (stop.kind === "charge" || stop.kind === "work" || (stop.kind === "arrive" && stop.overnight != null))));
  const toggle = (id: string) => setOpen((o) => ({ ...o, [id]: !isOpen(id) }));

  const firstMove = schedule.stops[0];
  const throwAtHome = firstMove.field && firstMove.minutes > 0;

  const truck = useTruck();
  const truckNow = truck && freshReading(truck.reading, Date.now()) ? truck.reading : null;
  const ahead = tracked && truckNow?.soc != null ? chargeAhead(schedule, tracked.mile, truckNow.soc, dayScenario(input, dayId)) : null;

  // Where the day stands: the truck's mile from tracking, else the clock against the plan.
  const [picksOpen, setPicksOpen] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const lastStopAbs = timeOf(schedule.stops[schedule.stops.length - 1]);
  const underway = props.nowAbs >= day.departAbs && props.nowAbs <= lastStopAbs + 30;
  const leaveOf = (stop: ScheduleStop) => (stop.kind === "depart" ? stop.departAbs : stop.departAbs + (timeOf(stop) - stop.arriveAbs));
  const estMile = (() => {
    if (tracked) return tracked.mile;
    const st = schedule.stops;
    for (let i = 0; i < st.length - 1; i += 1) {
      const dep = leaveOf(st[i]);
      const arr = timeOf(st[i + 1]);
      if (props.nowAbs < dep) return st[i].mile;
      if (props.nowAbs < arr) return st[i].mile + (st[i + 1].mile - st[i].mile) * ((props.nowAbs - dep) / Math.max(1, arr - dep));
    }
    return st[st.length - 1].mile;
  })();
  const nextIndex = schedule.stops.findIndex((stop, i) => i > 0 && stop.mile >= estMile - 0.5);
  const pastCount = underway && nextIndex > 0 ? nextIndex : 0;
  const nextStop: NextStopInfo | null = (() => {
    if (nextIndex <= 0 || props.nowAbs < day.departAbs - 240 || props.nowAbs > lastStopAbs) return null;
    const stop = schedule.stops[nextIndex];
    const here = Math.abs(stop.mile - estMile) < 0.5 && props.nowAbs >= timeOf(stop);
    const truckPct = ahead && ahead.stop.id === stop.id ? ahead.arrivePct : null;
    return {
      stop,
      here,
      started: underway,
      milesToGo: underway ? Math.max(0, stop.mile - estMile) : null,
      arriveAt: timeOf(stop),
      leaveAt: leaveOf(stop),
      atMile: estMile,
      truckPct,
      planPct: Math.round(stop.arriveSoc * 100),
      truckNav:
        truckNow?.routeDest && truckNow.routeArrivePct != null
          ? { dest: truckNow.routeDest, pct: Math.round(truckNow.routeArrivePct), minutes: truckNow.routeMinutes ?? null }
          : null,
    };
  })();
  // A parked, sleeping truck holds its charge, so its last reading still counts for the leave-by card.
  const truckForLeave =
    truck?.reading && truck.reading.soc != null && (truckNow || (truck.reading.state === "asleep" && truck.reading.at != null && Date.now() - truck.reading.at < 12 * 3600_000))
      ? truck.reading
      : null;
  const leave = leaveBy(schedule, day.departAbs, props.nowAbs, truckForLeave, reading?.onRoute ? reading.mile : null);
  // About 15 minutes out from a planned food run, a card to order ahead in the chain's own app.
  const orderCard = orderAhead(schedule, props.nowAbs, timeOf, tracked ? tracked.mile : null);
  // Re-read the log every half minute with the clock, so an arrival logged on the Log tab shows here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const recap = useMemo(() => dayRecap(schedule, readLog()), [schedule, Math.floor(props.nowAbs)]);
  const pushOn = useMemo(
    () => (dayId === "THU" ? pushOnCall({ input, livePlan: plan, baseline, nowAbs: props.nowAbs, arriveAbs: arrive }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dayId, input, plan, baseline, Math.floor(props.nowAbs), Math.round(arrive)],
  );
  const leaveOpen = leave != null;
  const refreshTruck = truck?.refresh;
  useEffect(() => {
    // One read when the card opens, without waking the truck.
    if (leaveOpen && refreshTruck) void refreshTruck();
  }, [leaveOpen, refreshTruck]);
  const [etaNote, setEtaNote] = useState<string | null>(null);
  // Fetched ahead, because the share sheet only opens straight after a tap.
  const [familyUrl, setFamilyUrl] = useState<string | null>(null);
  const truckLink = truck?.link ?? null;
  useEffect(() => {
    setFamilyUrl(null);
    if (!truckLink) return;
    familyLink(truckLink).then(setFamilyUrl, () => setFamilyUrl(null));
  }, [truckLink]);

  const shareEta = async () => {
    const words = tracked ? ` (${gapWords(tracked.gapMinutes).toLowerCase()})` : "";
    const text = `${cleanName(day.fromName)} to ${cleanName(day.toName)}: arriving about ${formatClock(arrive)}${words}. Could be ${formatClock(day.arriveAbs.best + shift)} to ${formatClock(day.arriveAbs.worst + shift)}.`;
    const link = truck?.link;
    if (!link || !familyUrl) {
      void shareText("Rover ETA", text);
      return;
    }
    // With the truck linked, the family gets a page that keeps itself up to date.
    void shareText("Rover ETA", `${text} Live: ${familyUrl}`);
    setEtaNote(null);
    const gap = tracked ? (beforeWork ? tracked.rawGapMinutes : tracked.gapMinutes) : 0;
    const next = schedule.stops.find((stop) => stop.kind !== "depart" && stop.kind !== "arrive" && (tracked ? stop.mile > tracked.mile + 0.5 : stop.arriveAbs >= props.nowAbs));
    try {
      await postEta(link, {
        etaAt: tripInstant(arrive).getTime(),
        destination: cleanName(day.toName),
        milesLeft: tracked ? Math.max(0, day.miles - tracked.mile) : day.miles,
        next: next ? cleanName(next.name) : null,
        status: gap > 30 ? "late" : gap > 10 ? "watch" : "ok",
        statusText: tracked ? gapWords(gap) : `Leaving ${formatClock(day.departAbs)}`,
        arrived: !!tracked && day.miles - tracked.mile < 0.5,
      });
    } catch (err) {
      setEtaNote(err instanceof Error ? `The live page didn't update: ${err.message}` : null);
    }
  };

  // Hero range: best to worst, with the likely time as the marker.
  const best = day.arriveAbs.best + shift;
  const worst = day.arriveAbs.worst + shift;
  const spanMin = Math.max(1, worst - best);
  const at = (abs: number) => `${Math.max(0, Math.min(100, ((abs - best) / spanMin) * 100))}%`;
  const planTick = Math.abs(base.arriveAbs.likely - day.arriveAbs.likely) > 1 ? base.arriveAbs.likely : null;
  const friLimit = dayId === "FRI" ? 2 * 1440 + 17 * 60 : null;
  const big = clockParts(arrive);
  const heroMid = tracked
    ? gapWords(beforeWork ? tracked.rawGapMinutes : tracked.gapMinutes)
    : props.nowAbs >= day.departAbs && props.nowAbs <= last.arriveAbs + 60
      ? "On the plan's clock. Turn on GPS or link the truck to track it."
      : `Leave ${shortClock(day.departAbs)}${throwAtHome ? ` · roll ${shortClock(firstMove.departAbs)}` : ""}${day.pushedByRest ? " · held for rest" : ""}`;

  const gpsChip = gps.error ? "NO GPS" : props.fixSource === "truck" && !gps.on ? "TRUCK" : gps.on ? "GPS ON" : "GPS OFF";

  const hotel = hotelPhone(last);
  const firstDecision = decisions.deadlines[0] ?? null;
  const late = decisions.late[0] ?? null;
  const decisionMarker = firstDecision
    ? { mile: mileAtAbs(schedule, firstDecision.atAbs), label: `${decisionTile(firstDecision).big} ${shortClock(firstDecision.atAbs)}` }
    : null;

  const chargeStops = schedule.stops.filter((s) => s.kind === "charge" || s.kind === "work");
  const chargeMinutes = chargeStops.reduce((sum, s) => sum + s.chargeMin, 0);
  const hoursTone: Tone = day.driveHours.likely > LIMIT_HOURS ? "fail" : day.driveHours.likely >= 8 ? "warn" : "ok";

  const otherDeadlines = decisions.deadlines.slice(1);
  const shownFlags = dayFlags.filter((flag) => flag.severity !== "info" && !(underway && /-limit$/.test(flag.id)));
  const showField = fieldMoved != null && day.flags.some((flag) => flag.ruleId === "DAYLIGHT_FIELDS");
  const headsUp =
    showField || alerts.length > 0 || otherDeadlines.length > 0 || decisions.late.length > 1 || (compare != null && compare.bypassSavesMinutes != null) || shownFlags.length > 0;

  return (
    <div className="screen">
      {nextStop && (
        <NextStopPanel
          info={nextStop}
          liveSetUp={day.workArrive?.windowStart != null ? day.workArrive.windowStart - SETUP_MIN : null}
          onAdd={
            props.onAddStop
              ? (minutes, charging) =>
                  props.onAddStop!({ dayId, mile: nextStop.atMile, minutes, charging, label: charging ? "Added stop, charging" : "Added stop" })
              : undefined
          }
        />
      )}
      {leave && <LeavePanel leave={leave} />}
      {orderCard && <OrderPanel card={orderCard} />}
      {recap && <RecapPanel recap={recap} place={townOf(day.toName)} />}
      <section className="panel hero" aria-label="Arrival">
        <div className="hero-top">
          <StatusPill tone={tone} />
          <button
            className={`pill ${gps.on && !gps.error ? "live" : "neutral"}`}
            onClick={gps.on ? gps.stop : gps.start}
            aria-pressed={gps.on}
            aria-label={gps.on ? "Tracking is on. Tap to turn it off." : "Tracking is off. Tap to turn it on."}
          >
            <Icon name="loc" size={13} /> {gpsChip}
          </button>
        </div>
        <div className="to">Arrive {cleanName(day.toName)}</div>
        <div className="eta-big" aria-label={`Arrive ${formatClock(arrive)}`}>
          <span className="t">{big.t}</span>
          <span className="ap">{big.ap}</span>
        </div>
        <div className="hero-sub">{heroMid}</div>
      </section>

      {(gps.on || tracked != null || props.fixSource != null) && <TrackPanel
        dayId={dayId}
        schedule={schedule}
        gps={gps}
        fixSource={props.fixSource}
        reading={reading}
        trackingOther={props.trackingOther}
        nowAbs={props.nowAbs}
        tracked={tracked}
        beforeWork={beforeWork}
        ahead={ahead}
        chain={chain}
        manualEta={props.manualEta}
        setManualEta={props.setManualEta}
        truthNotes={props.truthNotes ?? []}
      />}

      {dayId === "THU" && offRoute && day.workArrive && (
        <section className="panel" aria-label="LIVE check">
          <span className="label">LIVE · {formatClock(day.workArrive.windowStart ?? 0)}</span>
          <p className="sub">You're off route, so Rover can't check LIVE timing. Get back on I-95 or use the Tesla ETA.</p>
        </section>
      )}
      {risk && day.workArrive && !(workStop && props.nowAbs > workStop.departAbs) && (
        <section className="panel" aria-label="LIVE check">
          <div className="row">
            <span className="label">
              LIVE · {formatClock(risk.windowStart)} to {formatClock(day.workArrive.windowEnd ?? risk.windowStart)} · set up by {formatClock(risk.windowStart - SETUP_MIN)}
            </span>
            <StatusPill tone={risk.level === "ok" ? "ok" : risk.level === "tight" ? "warn" : "fail"} />
          </div>
          <div className="track">
            <div className="gap">
              Santee {formatClock(risk.projectedAbs)} ·{" "}
              {risk.marginMinutes >= 0 ? `${span(risk.marginMinutes)} to spare` : `${span(risk.marginMinutes)} late to set up`}
            </div>
            {risk.level !== "ok" && (
              <p className="sub">
                {risk.fallback
                  ? `Pull over at ${cleanName(risk.fallback.name)} (mile ${Math.round(risk.fallback.mile)}) and take LIVE from there, or join from the passenger seat while Kat drives.`
                  : "Join LIVE from the passenger seat while Kat drives the rest of the way."}
              </p>
            )}
          </div>
        </section>
      )}

      {pushOn && <PushOnPanel call={pushOn} onOptions={props.onOptions} />}

      {props.onPick && dayId in SHORT_PLACE && (!underway || picksOpen) && (
        <HotelPicks input={input} dayId={dayId as ChoiceDayId} pickedArrive={arrive} onPick={props.onPick} />
      )}
      {props.onPick && dayId in SHORT_PLACE && underway && (
        <button className="link-btn" onClick={() => setPicksOpen((v) => !v)} aria-expanded={picksOpen}>
          {picksOpen ? "Hide tonight's options" : `Change tonight's hotel (now ${SHORT_PLACE[dayId as ChoiceDayId][input.selections[dayId as ChoiceDayId]]})`}
        </button>
      )}

      <section className="panel batt" aria-label="Battery along the route">
        <div className="head">
          <span className="label">Battery along the route</span>
          <span className="mi">{Math.round(schedule.totalMiles)} mi</span>
        </div>
        <BatteryRoute schedule={schedule} timeOf={timeOf} decision={decisionMarker} atMile={tracked?.mile ?? null} />
        <p className="caption">{lowestWords(schedule)}</p>
        <div className="stat-row">
          <span className="stat">
            <Icon name="clock" size={15} className={`st-${hoursTone}`} />
            <b>{formatHoursUnit(day.driveHours.likely)}</b> of {LIMIT_HOURS}
          </span>
          <span className="stat">
            <Icon name="bolt" size={15} className="charge-text" />
            <b>
              {chargeStops.length} stop{chargeStops.length === 1 ? "" : "s"}
            </b>{" "}
            {Math.round(chargeMinutes)} min
          </span>
        </div>
      </section>

      <div className="rounds">
        <button className="round primary" onClick={props.onChecklist}>
          <span className="disc">
            <Icon name="list" size={22} />
          </span>
          Pre-Rove
        </button>
        <button className="round" onClick={props.onDrive}>
          <span className="disc">
            <Icon name="wheel" size={22} />
          </span>
          Drive
        </button>
        <button className="round" onClick={() => void shareEta()}>
          <span className="disc">
            <Icon name="share" size={22} />
          </span>
          Share ETA
        </button>
        {hotel ? (
          <a className="round call" href={tel(hotel.phone)} aria-label={`Call ${hotel.name}, ${hotel.phone}`}>
            <span className="disc">
              <Icon name="phone" size={22} />
            </span>
            Call hotel
          </a>
        ) : (
          <span />
        )}
      </div>
      {etaNote && <p className="note alert-text">{etaNote}</p>}
      {decisionUndo && input.selections[decisionUndo.day] === decisionUndo.to && (
        <div className="confirm-bar applied">
          <span className="grow sub">Switched to {SHORT_PLACE[decisionUndo.day][decisionUndo.to]}.</span>
          <button
            className="btn ghost"
            onClick={() => {
              props.onPick?.(decisionUndo.day, decisionUndo.from);
              setDecisionUndo(null);
            }}
          >
            Undo, back to {SHORT_PLACE[decisionUndo.day][decisionUndo.from]}
          </button>
        </div>
      )}

      {(firstDecision || late) && (
        <div className="alert-tiles">
          {firstDecision && (
            <div className="alert-tile decide" role="group" aria-label={`${firstDecision.text.title}. ${firstDecision.text.detail}`}>
              <span className="k">
                <Icon name="split" size={16} /> Decision
              </span>
              <span className="v">{decisionTile(firstDecision).big}</span>
              <span className="s">{decisionTile(firstDecision).small}</span>
              <span className="decide-btns">
                {decisionChoices(firstDecision, input.selections[firstDecision.dayId]).map((choice) => {
                  const picked = choice === input.selections[firstDecision.dayId];
                  const name = SHORT_PLACE[firstDecision.dayId as ChoiceDayId]?.[choice] ?? choice;
                  return (
                    <button key={choice} className={`decide-btn ${picked ? "on" : ""}`} onClick={() => answerDecision(firstDecision, choice)}>
                      {picked ? `Keep ${name}` : `Switch to ${name}`}
                    </button>
                  );
                })}
              </span>
            </div>
          )}
          {late &&
            (hotel ? (
              <a className="alert-tile" href={tel(hotel.phone)} aria-label={`${late.message} Call ${hotel.name}.`}>
                <span className="k">
                  <Icon name="phone" size={16} /> Hotel desk
                </span>
                <span className="v">After 10 PM</span>
                <span className="s">Call ahead</span>
                <Icon name="chev" size={16} />
              </a>
            ) : (
              <div className="alert-tile">
                <span className="k">
                  <Icon name="phone" size={16} /> Hotel desk
                </span>
                <span className="v">After 10 PM</span>
                <span className="s">{late.message}</span>
              </div>
            ))}
        </div>
      )}

      {headsUp && (
        <section className="panel" aria-label="Heads-up">
          <span className="label">Heads-up</span>
          {showField && fieldMoved && (
            <p className="sub">
              The midday field would fall after dark, so Nash's throw moves to {cleanName(fieldMoved.name)} at {formatClock(fieldMoved.arriveAbs)} while it's
              light.
            </p>
          )}
          {shownFlags.map((flag) => (
            <div className="flag" key={flag.id}>
              <Glyph tone={flag.severity === "fail" ? "fail" : flag.severity === "warn" ? "warn" : "ok"} />
              <div>
                <div className="t">{flag.title}</div>
                <div className="c">{flag.consequence}</div>
              </div>
            </div>
          ))}
          {alerts.map((alert) => (
            <div className="flag" key={alert.id}>
              <Glyph tone={/extreme|severe/i.test(alert.severity) ? "fail" : "warn"} />
              <div>
                <div className="t">{alert.event}</div>
                <div className="c">{alert.headline}</div>
              </div>
            </div>
          ))}
          {otherDeadlines.map((d) => (
            <div className="flag" key={`${d.letter}-${d.atAbs}`}>
              <Glyph tone="warn" />
              <div>
                <div className="t">{d.text.title}</div>
                <div className="c">{d.text.detail}</div>
              </div>
            </div>
          ))}
          {decisions.late.slice(1).map((l) => (
            <div className="flag" key={l.place}>
              <Glyph tone="warn" />
              <div className="c">{l.message}</div>
            </div>
          ))}
          {compare && compare.bypassSavesMinutes != null && (
            <div className="chips">
              <span className="chip">
                {compare.bypassSavesMinutes >= 0
                  ? `Tappan Zee saves ${Math.round(compare.bypassSavesMinutes)} min over the Bronx`
                  : `I-95 through the Bronx is ${Math.round(-compare.bypassSavesMinutes)} min faster right now`}
              </span>
            </div>
          )}
        </section>
      )}

      {aheadBands.length > 0 && (
        <section className="panel" aria-label="Road weather">
          <span className="label">Road weather</span>
          <div className="bands">
            {aheadBands.map((band, i) => (
              <div className="band" key={i}>
                <Glyph tone={SEVERITY_TONE[band.severity] ?? "ok"} size={12} />
                <span className="mono">{formatClock(tripAbs(new Date(band.startTime)))}</span>
                <span>
                  {band.condition} near {band.nearPlace}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel" aria-label="The run">
        <div className="run-head">
          <span className="label">The run</span>
          <span className="label">{wxById.size > 0 ? "Forecast loaded" : "No forecast yet"}</span>
        </div>
        <ol className="run">
          {pastCount > 0 && (
            <li className="run-done">
              <button className="link-btn" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>
                <Icon name="check" size={14} /> {pastCount} stop{pastCount === 1 ? "" : "s"} behind you · {showPast ? "hide" : "show"}
              </button>
            </li>
          )}
          {schedule.stops.map((stop, index) => {
            if (index < pastCount && !showPast) return null;
            const brk = schedule.breaks.find((b) => b.beforeStop === index)?.suggestion;
            if (stop.kind === "extra") {
              const added = (input.extraStops ?? []).find((e) => e.dayId === dayId && Math.abs(e.mile - stop.mile) < 0.01);
              return (
                <li key={stop.id} className="run-extra">
                  <span className="mono">{formatClock(timeOf(stop))}</span>
                  <span className="grow">
                    {stop.name} · {Math.round(stop.minutes)} min
                    {stop.departSoc > stop.arriveSoc + 0.005 ? ` · ${Math.round(stop.arriveSoc * 100)}% to ${Math.round(stop.departSoc * 100)}%` : ""}
                  </span>
                  {added && props.onRemoveStop && (
                    <button className="mini" aria-label="Remove this stop" onClick={() => props.onRemoveStop!(added.id)}>
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </li>
              );
            }
            return [
              brk && (
                <BreakItem key={`${stop.id}-break`} brk={brk} at={breakTime(brk)} open={isOpen(`${stop.id}-break`)} onToggle={() => toggle(`${stop.id}-break`)} />
              ),
              <StopItem
                key={stop.id}
                stop={stop}
                at={stop.kind === "depart" ? stop.departAbs : timeOf(stop)}
                open={isOpen(stop.id)}
                onToggle={() => toggle(stop.id)}
                wx={wxById.get(stop.id)}
                baby={babyById.get(stop.id)}
                throwAtHome={throwAtHome}
                windowed={stop.kind === "work" && day.workArrive?.windowEnd != null}
                late={stop.kind === "arrive" && late != null}
                liveWindow={
                  stop.kind === "work" && day.workArrive?.windowStart != null
                    ? `${shortClock(day.workArrive.windowStart)} to ${formatClock(day.workArrive.windowEnd ?? day.workArrive.windowStart)}, then roll · set up by ${formatClock(day.workArrive.windowStart - SETUP_MIN)}`
                    : null
                }
                socLines={[schedule.soc.buffer, schedule.soc.floor]}
                tonight={stop.kind === "arrive" ? tonight : null}
              />,
            ];
          })}
        </ol>
      </section>
    </div>
  );
}

export function RecapPanel({ recap, place }: { recap: DayRecap; place: string }) {
  const at = clockParts(recap.arriveAbs);
  const tone = recap.arriveGap > 45 ? "watch" : "ok";
  const pctLine =
    recap.arrivePct != null ? `Pulled in at ${recap.arrivePct}%, plan ${recap.planArrivePct}%.` : `Plan pulls in at ${recap.planArrivePct}%. No charge was logged at arrival.`;
  return (
    <section className="panel recap" aria-label="Day recap">
      <div className="row">
        <span className="label">Day recap</span>
        <span className="label">{place}</span>
      </div>
      <div className="leave-time">
        {at.t}
        <small>{at.ap}</small>
      </div>
      <div className={`leave-line ${tone}`}>
        <Icon name="bed" size={15} /> Arrived {gapPhrase(recap.arriveGap)}. Plan was {formatClock(recap.planArriveAbs)}.
      </div>
      <div className="leave-line">
        <Icon name="wheel" size={15} />{" "}
        {[
          recap.miles != null ? (Math.abs(recap.miles - recap.planMiles) <= 2 ? `${recap.miles} mi, as planned` : `${recap.miles} mi, plan ${recap.planMiles}`) : `Plan ${recap.planMiles} mi`,
          recap.roadMinutes != null ? `${hoursWords(recap.roadMinutes)} on the road, plan ${hoursWords(recap.planRoadMinutes)}` : null,
        ]
          .filter(Boolean)
          .join(". ")}
        .
      </div>
      <div className="leave-line">
        <Battery frac={(recap.arrivePct ?? recap.planArrivePct) / 100} /> {pctLine} {countWords(recap.charges, "charge stop", "charge stops").replace(/^./, (c) => c.toUpperCase())}
        {recap.charges === recap.planCharges ? ", as planned." : `, plan ${recap.planCharges === 0 ? "none" : countWords(recap.planCharges, "", "").trim()}.`}
      </div>
      <button className="pill neutral recap-share" onClick={() => void shareText("Rover day recap", recapText(recap, place, formatClock))}>
        <Icon name="share" size={13} /> Share with family
      </button>
    </section>
  );
}

interface NextStopInfo {
  stop: ScheduleStop;
  /** Parked at the stop right now. */
  here: boolean;
  started: boolean;
  milesToGo: number | null;
  arriveAt: number;
  leaveAt: number;
  atMile: number;
  /** The truck's own charge projected to this stop, 0 to 100, when it's linked and moving. */
  truckPct: number | null;
  planPct: number;
  /** What the truck's own navigation says about its destination, when one is set. */
  truckNav: { dest: string; pct: number; minutes: number | null } | null;
}

const ADD_MINUTES = [15, 30, 45, 60];

/** The one card that matters on the road: where the next stop is, when, what to charge to, and when to leave. */
export function NextStopPanel({ info, liveSetUp, onAdd }: { info: NextStopInfo; liveSetUp: number | null; onAdd?: (minutes: number, charging: boolean) => void }) {
  const { stop } = info;
  const [adding, setAdding] = useState(false);
  const [charging, setCharging] = useState(false);
  const kind =
    stop.kind === "arrive"
      ? stop.nodeId === "DEST"
        ? "Bethany"
        : stop.nodeId === "ORIGIN"
          ? "Home"
          : "Hotel"
      : stop.kind === "work"
        ? "LIVE"
        : stop.kind === "charge"
          ? "Charge"
          : "Stop";
  const title = !info.started ? "First stop" : info.here ? "You're here" : "Next stop";
  const chargeTo = Math.round(stop.departSoc * 100);
  const chargeFrom = Math.round(stop.arriveSoc * 100);
  const diff = info.truckPct != null ? info.truckPct - info.planPct : 0;
  return (
    <section className="panel next" aria-label="Next stop">
      <div className="row">
        <span className="label">{title}</span>
        <span className={`chip kind-${stop.kind === "arrive" ? "hotel" : kind.toLowerCase()}`}>{kind}</span>
      </div>
      <div className="next-name">{cleanName(stop.name)}</div>
      <div className="next-line">
        {info.milesToGo != null && !info.here ? `${Math.round(info.milesToGo)} mi · ` : ""}
        {info.here ? "Arrived" : "Arrive"} {formatClock(info.arriveAt)}
        {stop.kind === "arrive" ? ` with about ${chargeFrom}%` : ""}
      </div>
      {(stop.kind === "charge" || stop.kind === "work") && (
        <div className="next-line strong">
          <Icon name="bolt" size={15} className="charge-text" />
          <span>
            {chargeFrom}% to {chargeTo}%{stop.kind === "charge" ? ` · about ${Math.round(stop.chargeMin)} min` : ""} · leave {formatClock(info.leaveAt)}
          </span>
        </div>
      )}
      {stop.kind === "work" && liveSetUp != null && <div className="next-line">Set up by {formatClock(liveSetUp)}, then roll when LIVE ends.</div>}
      {info.truckPct != null && (
        <div className={`next-line ${Math.abs(diff) > 5 ? "watch-text" : ""}`}>
          <Icon name="truck" size={15} />
          <span>
            Truck's charge gets you there with about {info.truckPct}%. Rover planned {info.planPct}%.
            {diff < -5 ? " Charge a bit longer at the stop before, or drive gentler." : ""}
          </span>
        </div>
      )}
      {info.truckNav && (
        <div className="next-line">
          <Icon name="truck" size={15} />
          <span>
            Truck's navigation: {cleanName(info.truckNav.dest)}, {info.truckNav.pct}% on arrival
            {info.truckNav.minutes != null ? `, ${Math.round(info.truckNav.minutes)} min out` : ""}.
          </span>
        </div>
      )}
      {onAdd && info.started && !adding && (
        <button className="link-btn" onClick={() => setAdding(true)}>
          <Icon name="plus" size={14} /> Add a stop here
        </button>
      )}
      {onAdd && adding && (
        <div className="add-stop">
          <label className="add-check">
            <input type="checkbox" checked={charging} onChange={(e) => setCharging(e.target.checked)} /> Charging while stopped
          </label>
          <div className="add-mins">
            {ADD_MINUTES.map((m) => (
              <button
                key={m}
                className="pill neutral"
                onClick={() => {
                  onAdd(m, charging);
                  setAdding(false);
                  setCharging(false);
                }}
              >
                {m} min
              </button>
            ))}
            <button className="link-btn" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function PushOnPanel({ call, onOptions }: { call: PushOn; onOptions?: () => void }) {
  return (
    <section className="panel leave watch" aria-label="Tonight's call">
      <div className="row">
        <span className="label">Tonight's call</span>
        <span className="label">Push on?</span>
      </div>
      <div className="leave-line watch">
        <Icon name="warn" size={15} /> Friday's forecast is {formatHoursUnit(call.friHere)} of driving from {call.here}, over the {LIMIT_HOURS} h line.
      </div>
      <div className="leave-line">
        <Icon name="bed" size={15} /> {call.there} is {call.extraMin} min more tonight, arriving about {formatClock(call.arriveThereAbs)}. Friday drops to{" "}
        {formatHoursUnit(call.friThere)}.
      </div>
      {onOptions && (
        <button className="pill neutral recap-share" onClick={onOptions}>
          <Icon name="sliders" size={13} /> Compare in Options
        </button>
      )}
    </section>
  );
}

export function LeavePanel({ leave }: { leave: LeaveBy }) {
  const when = clockParts(leave.leaveAbs);
  const right = leave.minutesToGo > 0 ? `IN ${leave.minutesToGo} MIN` : leave.minutesToGo === 0 ? "NOW" : `${-leave.minutesToGo} MIN PAST`;
  return (
    <section className={`panel leave ${leave.chargeTone === "watch" ? "watch" : ""}`} aria-label="Leave by">
      <div className="row">
        <span className="label">Leave by</span>
        <span className="label">{right}</span>
      </div>
      <div className="leave-time">
        {when.t}
        <small>{when.ap}</small>
      </div>
      <div className={`leave-line ${leave.chargeTone}`}>
        <Battery frac={(leave.truckPct ?? leave.planPct) / 100} /> {leave.chargeLine}
      </div>
      {leave.first && (
        <div className="leave-line">
          <Icon name="bolt" size={15} className="charge-text" /> First stop {cleanName(leave.first.name)} at about {formatClock(leave.first.atAbs)}. Mile{" "}
          {Math.round(leave.first.mile)}, arriving with {leave.first.arrivePct}%.
        </div>
      )}
    </section>
  );
}

/** Order ahead: the chain's app or site for each spot at the next food stop, with the store and the saved order. Rover never pays. */
export function OrderPanel({ card }: { card: OrderAhead }) {
  const right = card.minutesToGo > 0 ? `IN ${card.minutesToGo} MIN` : "NOW";
  return (
    <section className="panel order" aria-label="Order ahead">
      <div className="row">
        <span className="label">Order ahead · {card.stop.kind === "arrive" ? townOf(card.stop.name) : shortStop(card.stop)}</span>
        <span className="label">{right}</span>
      </div>
      {card.orders.map((line) => (
        <div className="order-line" key={line.place.name}>
          <div className="order-head">
            <Icon name={line.kind === "coffee" ? "cup" : "food"} size={18} /> Order {line.brand} now
          </div>
          {line.place.address && <div className="leave-line">Pick this store: {line.place.address}</div>}
          <div className="leave-line">{line.dish ?? "Your order here is still to come."}</div>
          <a className="btn solid wide order-go" href={line.url} target="_blank" rel="noreferrer">
            Open {line.brand}
          </a>
        </div>
      ))}
      <p className="note">You pick the store, check the order and pay in the app. Rover never orders or pays.</p>
    </section>
  );
}

/** Tracking, the truck reading and the no-signal fallback, in one slim panel. */
function TrackPanel(props: {
  dayId: DayId;
  schedule: DaySchedule;
  gps: GpsState & { start: () => void; stop: () => void };
  fixSource: "gps" | "truck" | null;
  reading: TrackReading | null;
  trackingOther: DayId | null;
  nowAbs: number;
  tracked: TrackReading | null;
  beforeWork: boolean;
  ahead: ReturnType<typeof chargeAhead>;
  chain: string[];
  manualEta: Record<string, number>;
  setManualEta: (legId: string, minutes: number | null) => void;
  truthNotes: string[];
}) {
  const { gps, reading, tracked, schedule, dayId } = props;
  const truck = useTruck();
  let status: ReactNode = null;
  if (gps.error) status = <p className="sub alert-text">{gps.error}</p>;
  else if (reading?.offPlanClock) status = <p className="sub">The phone's clock is far from {SOL[dayId]}'s plan, so there's no gap to read today.</p>;
  else if (reading && !reading.onRoute) status = <p className="sub">You're {Math.round(reading.offRouteMiles)} mi from {SOL[dayId]}'s route.</p>;
  else if (gps.on && !reading && props.trackingOther) status = <p className="sub">Tracking {SOL[props.trackingOther]}. Open that day to see the gap.</p>;
  else if (gps.on && !reading) status = <p className="sub">Waiting for a location fix.</p>;
  else if (!gps.on && props.fixSource !== "truck") status = <p className="sub">GPS is off. Tap GPS OFF above to see the gap to plan. It works offline.</p>;
  const gap = tracked ? (props.beforeWork ? tracked.rawGapMinutes : tracked.gapMinutes) : 0;
  return (
    <section className="panel" aria-label="Plan against actual">
      <div className="row">
        <span className="label">Plan vs actual</span>
        {tracked && (
          <span className="sub mono">
            mi {Math.round(tracked.mile)} of {Math.round(schedule.totalMiles)}
          </span>
        )}
      </div>
      <div className="track">
        {truck?.link && <TruckRow truck={truck} ahead={props.ahead} />}
        {truck?.link &&
          props.truthNotes.map((note) => (
            <p className="note truth-note" key={note}>
              {note}
            </p>
          ))}
        {status}
        {tracked && (
          <>
            <div className={`gap ${gap > 30 ? "st-warn" : ""}`}>{tracked.parkedAt ? `Parked at ${cleanName(tracked.parkedAt)}` : gapWords(gap)}</div>
            <div className="meter">
              <i style={{ width: `${Math.round(tracked.fraction * 100)}%` }} />
              <b title="Where the plan has you now" style={{ left: `${Math.round(Math.max(0, Math.min(1, plannedFraction(schedule, props.nowAbs))) * 100)}%` }} />
            </div>
            {props.beforeWork && Math.round(tracked.rawGapMinutes) !== Math.round(tracked.gapMinutes) && (
              <p className="note">The parked time at Santee absorbs this, so the hotel arrival holds.</p>
            )}
          </>
        )}
      </div>
      <details className="manual">
        <summary>No signal? Type Tesla's drive minutes</summary>
        {props.chain.slice(0, -1).map((from, i) => {
          const id = legId(from, props.chain[i + 1]);
          const to = maybeNode(props.chain[i + 1])?.name ?? props.chain[i + 1];
          return (
            <label className="manual-row" key={id}>
              <span className="sub">To {cleanName(to)}</span>
              <input
                type="number"
                inputMode="numeric"
                placeholder="min"
                value={props.manualEta[id] ?? ""}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  props.setManualEta(id, e.target.value === "" || !Number.isFinite(value) || value <= 0 ? null : value);
                }}
              />
            </label>
          );
        })}
        <p className="note">Minutes replace the plan's estimate for that leg until cleared.</p>
      </details>
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function TruckRow({ truck, ahead }: { truck: NonNullable<ReturnType<typeof useTruck>>; ahead: ReturnType<typeof chargeAhead> }) {
  const r = truck.reading;
  const stale = r?.at != null && Date.now() - r.at > 10 * 60_000;
  return (
    <>
      <div className="truck-row">
        {r?.soc != null && <Battery frac={r.soc / 100} />}
        {r && r.state !== "unlinked" ? (
          <span className="grow">
            <span className="tr-head mono">TRUCK {truckParts(r).head}</span>
            <span className="tr-state">{cap(truckParts(r).state)}</span>
          </span>
        ) : (
          <span className="grow mono">TRUCK {truck.busy ? "reading" : "no reading yet"}</span>
        )}
        <button className="mini" disabled={truck.busy} onClick={() => void truck.refresh(r?.state === "asleep")}>
          {r?.state === "asleep" ? "WAKE" : "READ"}
        </button>
      </div>
      {r?.at != null && (stale || r.state === "asleep") && <p className="note">Last reading {agoWords(r.at)}.</p>}
      {r?.note && <p className="note">{r.note}</p>}
      {truck.error && <p className="note alert-text">{truck.error}</p>}
      {ahead && (
        <p className={`sub ${ahead.arrivePct < 12 ? "alert-text" : ""}`}>
          {ahead.arrivePct <= 0
            ? `At today's ${Math.round(r?.soc ?? 0)}%, you'd need a charge before ${cleanName(ahead.stop.name)}, ${Math.round(ahead.milesToGo)} mi away. The plan arrives with ${ahead.planPct}%.`
            : `About ${ahead.arrivePct}% at ${cleanName(ahead.stop.name)} in ${Math.round(ahead.milesToGo)} mi. The plan arrives with ${ahead.planPct}%.`}
        </p>
      )}
    </>
  );
}

/** Map, Call and Send for one place. Send goes to the truck's navigation when it's linked, else to the share sheet. */
export function SpotActions({ spot }: { spot: Spot }) {
  const truck = useTruck();
  const [sent, setSent] = useState<"idle" | "sending" | "sent" | "shared" | "failed">("idle");
  const [why, setWhy] = useState<string | null>(null);
  const send = async () => {
    const text = spotText(spot);
    // After a failed send, the next tap goes to the share sheet, which reaches the Tesla app.
    if (truck?.link && sent !== "failed") {
      setSent("sending");
      const result = await truck.send(text);
      if (result?.ok) {
        setSent("sent");
        setWhy(null);
        return;
      }
      setWhy(result?.note ?? "The truck didn't take it.");
      setSent("failed");
      return;
    }
    if (await shareText(spot.name, text)) setSent(truck?.link ? "shared" : "idle");
  };
  const label = {
    idle: truck?.link ? `Send ${spot.name} to the truck` : `Share ${spot.name} to the Tesla app`,
    sending: "Sending",
    sent: `Sent ${spot.name} to the truck`,
    shared: `Shared ${spot.name}`,
    failed: `Share ${spot.name} from the phone`,
  }[sent];
  return (
    <>
      <span className="acts">
        <a className="mini" href={mapsUrl(spot)} target="_blank" rel="noreferrer" aria-label={`Map ${spot.name}`} title="Map">
          <Icon name="pin" size={16} />
        </a>
        {spot.phone && (
          <a className="mini" href={tel(spot.phone)} aria-label={`Call ${spot.name}, ${spot.phone}`} title="Call">
            <Icon name="phone" size={16} />
          </a>
        )}
        <button
          className={`mini ${sent === "sent" || sent === "shared" ? "sent" : sent === "failed" ? "failed" : ""}`}
          disabled={sent === "sending"}
          aria-label={label}
          title={why ?? label}
          onClick={() => void send()}
        >
          <Icon name={sent === "sent" || sent === "shared" ? "check" : "send"} size={16} />
        </button>
      </span>
      {sent === "failed" && why && (
        <span className="spot-why" role="status">
          {why} Tap Send again to share it from the phone.
        </span>
      )}
    </>
  );
}

const STATE_WORDS: Record<OpenState, string> = { open: "", unknown: "", closing: "Closes soon after you get there", closed: "Closed by then" };

function closesWords(state: OpenState): string | null {
  return STATE_WORDS[state] || null;
}

function placeSub(place: Place): string | null {
  const bits: string[] = [];
  if (place.minutes) bits.push(`${place.minutes} min away`);
  // A real order wins the line; until there is one, the hours matter more.
  if (place.dish && place.dish !== "Order to come") bits.push(place.dish);
  else if (place.hours) bits.push(place.hours);
  if (place.dish === "Order to come") bits.push("order to come");
  if (place.verified === false) bits.push("unverified");
  return bits.length > 0 ? bits.join(" · ") : null;
}

interface TileSpec {
  key: string;
  icon: IconName;
  iconClass?: string;
  value: ReactNode;
  valueClass?: string;
  lines: ReactNode[];
  spot?: Spot;
  /** The chain's own ordering page, for a food or coffee spot that has one. */
  order?: OrderLink | null;
  muted?: boolean;
  bar?: { from: number; to: number; buffer: number };
  /** Buttons that open Maps, for a stop with nothing scouted. */
  links?: { label: string; url: string }[];
}

function Tile({ tile }: { tile: TileSpec }) {
  return (
    <div className={`tile2 ${tile.muted ? "muted" : ""}`}>
      <div className="top">
        <Icon name={tile.icon} size={18} className={tile.iconClass} />
        {tile.spot && <SpotActions spot={tile.spot} />}
      </div>
      {tile.bar && (
        <div className="inout" aria-hidden="true">
          <i style={{ left: `${Math.round(tile.bar.from * 100)}%`, width: `${Math.max(1, Math.round((tile.bar.to - tile.bar.from) * 100))}%` }} />
          <b style={{ left: `${Math.round(tile.bar.buffer * 100)}%` }} />
        </div>
      )}
      <div className={`v ${tile.valueClass ?? ""}`}>{tile.value}</div>
      {tile.lines.map((line, i) => (
        <div className="s" key={i}>
          {line}
        </div>
      ))}
      {tile.order && !tile.muted && (
        <a className="tile-order" href={tile.order.url} target="_blank" rel="noreferrer" aria-label={`Order ahead at ${tile.order.brand}`}>
          Order ahead
        </a>
      )}
      {tile.links && tile.links.length > 0 && (
        <div className="tile-links">
          {tile.links.map((link) => (
            <a key={link.label} className="tile-order" href={link.url} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function weatherIcon(wx: StopForecast, abs: number): IconName {
  if (/rain|snow|ice|storm|cloud|overcast|fog|drizzle/i.test(wx.condition)) return "cloud";
  const clock = ((abs % 1440) + 1440) % 1440;
  return clock >= 17 * 60 || clock < 7 * 60 ? "moon" : "thermo";
}

/** The tiles for one stop: charge, lodging, food, coffee, the throw or walk, and weather with clothing. */
function stopTiles(
  stop: ScheduleStop,
  wx: StopForecast | undefined,
  baby: StopForecast | undefined,
  socLines: number[],
  liveWindow: string | null,
  tonight: TonightTarget | null = null,
) {
  const node = maybeNode(stop.nodeId);
  const places = placesFor(stop.nodeId);
  const tiles: TileSpec[] = [];
  const backups: string[] = [];
  if (stop.kind === "charge" || stop.kind === "work") {
    const kw = node?.kw ? `${node.kw} kW${node.stalls ? ` · ${node.stalls} stalls` : ""}` : null;
    const charged = stop.departSoc - stop.arriveSoc > 0.005;
    tiles.push({
      key: "charge",
      icon: stop.kind === "work" ? "live" : "bolt",
      iconClass: "charge-text",
      value: charged ? `${socPct(stop.arriveSoc, socLines)} → ${socPct(stop.departSoc)}` : `${socPct(stop.arriveSoc, socLines)}, no charge`,
      valueClass: "charge-text",
      lines: [stop.kind === "work" && liveWindow ? `LIVE ${liveWindow}` : null, kw ?? `${Math.round(stop.chargeMin)} min plugged in`].filter(Boolean),
      bar: { from: stop.arriveSoc, to: stop.departSoc, buffer: socLines[0] },
      spot: stop.point ? { name: `Tesla Supercharger ${cleanName(stop.name)}`, lat: stop.point.lat, lon: stop.point.lon, address: node?.address } : undefined,
    });
  }
  if (stop.kind === "arrive" && node?.type === "hotel") {
    tiles.push({
      key: "lodging",
      icon: "bed",
      value: cleanName(node.name),
      lines: [node.address ?? "Overnight"],
      spot: { name: node.name, address: node.address, lat: node.lat, lon: node.lon, phone: node.phone },
    });
  }
  const night = stop.kind === "arrive" ? stop.overnight : undefined;
  if (night) {
    // Sized for tomorrow when Rover could work it out: the charge that makes the next day's deadline.
    const to = tonight ? Math.max(tonight.target, night.fromSoc) : night.toSoc;
    const extra = night.totalMin - night.chargeMin;
    const chargeMin = tonight ? chargeMinutes(night.fromSoc, to, night.kw <= 150 ? 100 : 140) : night.chargeMin;
    const why: ReactNode[] = [];
    if (tonight) {
      why.push(`Leaving ${formatClock(tonight.departAbs)}, ${socPct(to)} gets you to ${tonight.what} about ${formatClock(tonight.atAbs)}`);
      if (tonight.short && tonight.deadlineAbs != null) {
        why.push(<span className="alert-text">Even full, that's under 30 min before LIVE. Leave earlier for a buffer.</span>);
      }
      if (tonight.lower) {
        why.push(
          <span className={tonight.lower.late ? "alert-text" : undefined}>
            At {socPct(tonight.lower.soc)}: {formatClock(tonight.lower.atAbs)}
            {tonight.lower.late && tonight.deadlineAbs != null ? `, after LIVE starts at ${formatClock(tonight.deadlineAbs)}` : ""}
          </span>,
        );
      }
    }
    tiles.push({
      key: "overnight",
      icon: "bolt",
      iconClass: "charge-text",
      value: `${socPct(night.fromSoc)} → ${socPct(to)} tonight`,
      valueClass: "charge-text",
      lines: night.hotelEv
        ? [
            "Plug in at the hotel's own chargers overnight. No trip needed if one works.",
            `Backup: ${cleanName(night.name)} · ${night.miles} mi, about ${Math.round(chargeMin + extra)} min`,
            ...why,
          ]
        : [`${cleanName(night.name)} · ${night.miles} mi`, `About ${Math.round(chargeMin + extra)} min`, ...why],
      bar: { from: night.fromSoc, to, buffer: socLines[0] },
      spot: { name: `Tesla Supercharger ${cleanName(night.name)}`, lat: night.point.lat, lon: night.point.lon, address: night.address ?? undefined },
    });
  }
  // Check hours against when the truck is actually there, so a place that shuts before arrival hands over to its backup.
  const arriveClock = stop.arriveAbs;
  const leaveClock = Math.max(stop.departAbs, stop.arriveAbs);
  const food = stop.kind === "depart" ? null : pickOpen(places.food, arriveClock, leaveClock);
  if (food) {
    const closes = closesWords(food.state);
    tiles.push({
      key: "food",
      icon: "food",
      value: food.pick.name,
      lines: [
        food.skipped ? `${food.skipped.name} is closed by then` : stop.food ? "Planned food run" : null,
        closes ? <span className="alert-text">{closes}</span> : placeSub(food.pick),
      ].filter(Boolean),
      spot: food.pick,
      order: orderLinkFor(food.pick.name),
      muted: food.state === "closed",
    });
    // With more than one spot here, the full list below replaces the one-name backup.
    if (food.backup && (places.food ?? []).length < 3) backups.push(`food: ${food.backup.name}`);
  } else if (stop.kind === "charge" || stop.kind === "work") {
    // No scouted food here (a charger the truck chose, or one not surveyed yet): Maps shows what's open around it now.
    const point = stop.point ?? (node ? { lat: node.lat, lon: node.lon } : null);
    tiles.push({
      key: "food",
      icon: "food",
      value: point ? "Food and coffee here" : "Food and coffee near you",
      lines: [stop.food ? "Planned food run" : null, point ? "Not scouted yet. Maps shows what's open around the charger." : "The truck picks this charger. Tap when you're there."].filter(Boolean),
      links: [
        { label: "Find food", url: nearbyUrl("food", point) },
        { label: "Find coffee", url: nearbyUrl("coffee", point) },
      ],
    });
  } else if (stop.food) {
    tiles.push({ key: "food", icon: "food", value: "Takeout not checked yet", lines: ["Planned food run"], muted: true });
  }
  const coffee = stop.kind === "arrive" ? null : pickOpen(places.coffee, arriveClock, leaveClock);
  // When the food run and the coffee are the same place (a Wawa at the stalls), show it once.
  const sameSpot = !!(food && coffee && coffee.pick.name === food.pick.name && coffee.state !== "closed");
  if (sameSpot) {
    const foodTile = tiles.find((tile) => tile.key === "food");
    if (foodTile) foodTile.lines = [...foodTile.lines, "Coffee here too"];
    if (coffee!.backup) backups.push(`coffee: ${coffee!.backup.name}`);
  } else if (coffee) {
    const closes = closesWords(coffee.state);
    tiles.push({
      key: "coffee",
      icon: "cup",
      value: coffee.pick.name,
      lines: [coffee.skipped ? `${coffee.skipped.name} is closed by then` : null, closes ? <span className="alert-text">{closes}</span> : placeSub(coffee.pick)].filter(Boolean),
      spot: coffee.pick,
      order: orderLinkFor(coffee.pick.name),
      muted: coffee.state === "closed",
    });
    if (coffee.backup) backups.push(`coffee: ${coffee.backup.name}`);
  }
  if (stop.halftime) {
    // Halftime wants a park with a path, which the field list doesn't cover, so Maps finds one around the charger.
    const point = stop.point ?? (node ? { lat: node.lat, lon: node.lon } : null);
    const fields = places.field ?? [];
    tiles.push({
      key: "park",
      icon: "paw",
      value: fields[0] ? fields[0].name : "Park with a walking path",
      lines: [`Halftime walk for Nash, ${Math.round(stop.minutes)} min stop`, fields[0] ? "Or find a park with a path nearby" : "Maps shows parks with trails around the charger"],
      links: [{ label: "Find a park", url: nearbyUrl("park", point) }],
      spot: fields[0] && (fields[0].address || fields[0].lat != null) ? fields[0] : undefined,
    });
  } else if (stop.field) {
    const fields = places.field ?? [];
    tiles.push(
      fields.length > 0
        ? {
            key: "throw",
            icon: "ball",
            value: fields[0].name,
            lines: ["Nash's throw", fields[1] ? `Backup: ${fields[1].name}` : placeSub(fields[0])].filter(Boolean),
            spot: fields[0].address || fields[0].lat != null ? fields[0] : undefined,
          }
        : { key: "throw", icon: "ball", value: "Field not checked yet", lines: ["Nash's throw"], muted: true },
    );
  }
  // Thursday's work stop: Kat walks Nash on the leash, so the field list becomes a walk spot.
  if (stop.kind === "work" && !stop.field && places.field?.[0]) {
    const spot = places.field[0];
    tiles.push({ key: "walk", icon: "paw", value: spot.name, lines: ["Leashed walk with Kat"], spot: spot.address || spot.lat != null ? spot : undefined });
  }
  if (wx) {
    tiles.push({
      key: "wx",
      icon: weatherIcon(wx, stop.arriveAbs),
      value: `${Math.round(wx.tempF)}°F ${wx.condition.toLowerCase()}`,
      lines: [`${JACKET_WORDS[wx.jacketLevel]} for adults`, `${baby ? JACKET_WORDS[baby.jacketLevel] : "One more layer"} for Brody`, wx.rainGear ? "Rain gear" : null].filter(
        Boolean,
      ),
    });
  }
  const names = backups.map((b) => b.split(": ")[1]);
  const backupLine = names.length === 2 && names[0] === names[1] ? `Backup for both: ${names[0]}` : backups.length > 0 ? `Backup ${backups.join(", ")}` : null;
  const allFood = stop.kind === "depart" ? [] : foodAt(places.food, arriveClock, leaveClock);
  return { tiles, backupLine, allFood: allFood.length >= 3 ? allFood : [] };
}

const FOOD_STATE: Record<OpenState, string> = { open: "Open", unknown: "Hours not listed", closing: "Closes soon", closed: "Closed by then" };

/** Every food spot at the stop, so the choice can wait until you see what you're in the mood for. Your order shows where there is one. */
function AllFood({ rows }: { rows: { place: Place; state: OpenState }[] }) {
  const open = rows.filter((r) => r.state === "open" || r.state === "closing").length;
  return (
    <details className="manual food-all">
      <summary>
        All {rows.length} food spots here, {open} open then
      </summary>
      <ul className="food-list">
        {rows.map(({ place, state }) => {
          const order = place.dish && place.dish !== "Order to come" ? place.dish : null;
          const bits = [FOOD_STATE[state], place.miles != null ? `${place.miles} mi` : null, place.hours].filter(Boolean).join(" · ");
          return (
            <li key={place.name} className={state === "closed" ? "muted" : ""}>
              <div className="fl-main">
                <span className="fl-name">{place.name}</span>
                <span className={`fl-sub ${state === "closing" || state === "closed" ? "alert-text" : ""}`}>{bits}</span>
                {order ? <span className="fl-order">Your order: {order}</span> : place.known ? <span className="fl-known">{place.known}</span> : null}
              </div>
              <SpotActions spot={place} />
            </li>
          );
        })}
      </ul>
    </details>
  );
}

const WHO_ICON: Record<CareBadge["who"], IconName> = { Brody: "baby", Nash: "paw", Minnie: "cat" };

function CareBadges({ care }: { care: CareBadge[] }) {
  if (care.length === 0) return null;
  return (
    <div className="care">
      {care.map((badge) => (
        <div className={`badge ${badge.alert ? "alert" : ""}`} key={badge.who}>
          <div className="top">
            <span className="disc">
              <Icon name={WHO_ICON[badge.who]} size={16} />
            </span>
            {badge.tag && <span className="tag">{badge.tag}</span>}
          </div>
          <span className="who">{badge.who.toUpperCase()}</span>
          <span className="w">{badge.word}</span>
          <span className="s">{badge.sub}</span>
        </div>
      ))}
    </div>
  );
}

function StopItem(props: {
  stop: ScheduleStop;
  at: number;
  open: boolean;
  onToggle: () => void;
  wx: StopForecast | undefined;
  baby: StopForecast | undefined;
  throwAtHome: boolean;
  windowed: boolean;
  late: boolean;
  liveWindow: string | null;
  socLines: number[];
  tonight?: TonightTarget | null;
}) {
  const { stop, open, wx } = props;
  const [petInfo, setPetInfo] = useState(false);
  const middle = stop.kind === "charge" || stop.kind === "work";
  const kind = stop.kind === "depart" ? "start" : stop.kind === "arrive" ? "hotel" : "charge";
  const nodeIcon: IconName | null = stop.kind === "arrive" ? (stop.nodeId === "ORIGIN" ? "home" : "bed") : stop.kind === "work" ? "live" : middle ? "bolt" : null;
  const hotel = stop.kind === "arrive" ? hotelPhone(stop) : null;
  const stalls = useStalls(stop.point, middle);
  const where = stop.nodeId === "DEST" ? "Bethany" : stop.nodeId === "ORIGIN" ? "home" : "overnight";
  const meta =
    stop.kind === "depart"
      ? props.throwAtHome
        ? `Depart · ${Math.round(stop.minutes)} min with Nash first`
        : "Depart"
      : stop.kind === "arrive"
        ? `Mile ${Math.round(stop.mile)} · ${where}`
        : stop.kind === "work"
          ? `Mile ${Math.round(stop.mile)} · LIVE work stop · ${Math.round(stop.minutes)} min`
          : `Mile ${Math.round(stop.mile)} · ${Math.round(stop.minutes)} min stop`;
  const chips: ReactNode[] = [];
  if (stalls)
    chips.push(
      <span className={`chip ${stalls.tone === "watch" ? "alert" : "live"}`} key="stalls">
        <Icon name="bolt" size={13} /> {stalls.text}
      </span>,
    );
  if (!middle) {
    chips.push(
      <span className="chip" key="soc">
        <Battery frac={stop.kind === "depart" ? stop.departSoc : stop.arriveSoc} />{" "}
        {socPct(stop.kind === "depart" ? stop.departSoc : stop.arriveSoc, stop.kind === "arrive" ? props.socLines : [])}
      </span>,
    );
  } else if (!open) {
    chips.push(
      <span className="chip" key="soc">
        <Icon name="bolt" size={13} className="charge-text" /> {socPct(stop.arriveSoc, props.socLines)} → {socPct(stop.departSoc)}
      </span>,
    );
    if (stop.food)
      chips.push(
        <span className="chip" key="food">
          <Icon name="food" size={13} /> Food run
        </span>,
      );
  }
  if (wx && !(middle && open))
    chips.push(
      <span className="chip" key="wx">
        <Icon name={weatherIcon(wx, stop.arriveAbs)} size={13} /> {Math.round(wx.tempF)}°F {wx.condition}
      </span>,
    );
  if (stop.field && !(middle && open))
    chips.push(
      <span className="chip" key="throw">
        <Icon name="ball" size={13} /> Nash's throw
      </span>,
    );
  // Name the alert itself. The late check-in needs no chip of its own when the hotel's Desk chip is there.
  const alertTask = stop.tasks.find((t) => t.alert && !(t.lateDesk && hotel));
  if (alertTask && !open)
    chips.push(
      <span className="chip alert" key="alert">
        <Icon name="warn" size={13} /> {alertTask.short ?? "Needs a look"}
      </span>,
    );
  if (stop.overnight && !open)
    chips.push(
      <span className="chip" key="night">
        <Icon name="bolt" size={13} className="charge-text" /> Charge tonight
      </span>,
    );
  if (hotel)
    chips.push(
      <a className={`chip ${props.late ? "alert" : ""}`} key="desk" href={tel(hotel.phone)} aria-label={`Call ${hotel.name}, ${hotel.phone}`}>
        <Icon name="phone" size={13} /> Desk: call
      </a>,
    );

  const { tiles, backupLine, allFood } = open ? stopTiles(stop, wx, props.baby, props.socLines, props.liveWindow, props.tonight ?? null) : { tiles: [], backupLine: null, allFood: [] };
  const showCard = open && (tiles.length > 0 || stop.care.length > 0 || stop.tasks.length > 0);
  const petMode = stop.food && !props.windowed && middle;
  return (
    <li className={`run-item ${middle ? "charge" : ""}`}>
      <span className={`node ${kind}`} aria-hidden="true">
        {nodeIcon && <Icon name={nodeIcon} size={middle ? 18 : 16} />}
      </span>
      <div className="run-main">
        <button className="run-title" onClick={props.onToggle} aria-expanded={open}>
          <span className="what">{cleanName(stop.name)}</span>
          <span className="when">{formatClock(props.at)}</span>
        </button>
        <div className="run-meta">{meta}</div>
        {chips.length > 0 && <div className="chips">{chips}</div>}
        {showCard && (
          <div className="stop-card">
            {tiles.length > 0 && (
              <div className="tiles2">
                {tiles.map((tile) => (
                  <Tile tile={tile} key={tile.key} />
                ))}
              </div>
            )}
            {backupLine && <p className="note">{backupLine}</p>}
            {allFood.length > 0 && <AllFood rows={allFood} />}
            <CareBadges care={stop.care} />
            {petMode && (
              <>
                <div className="petmode">
                  <Icon name="people" size={17} />
                  <span className="grow">Pet Mode on · one adult in</span>
                  <button className="mini" onClick={() => setPetInfo((v) => !v)} aria-expanded={petInfo} aria-label="About Pet Mode">
                    <Icon name="info" size={17} />
                  </button>
                </div>
                {petInfo && (
                  <p className="sub">
                    Pet Mode holds the cabin for Nash and Minnie while one adult goes in, and the other stays close. It needs cell signal on the truck and the
                    phone to show the cabin temperature.
                  </p>
                )}
              </>
            )}
            {stop.tasks.length > 0 && (
              <details className="manual">
                <summary>Why these, in full</summary>
                <ul className="why-list">
                  {stop.tasks.map((task, i) => (
                    <li key={i} className={task.alert ? "alert" : ""}>
                      <b>{task.who.toUpperCase()}</b> {task.text}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function BreakItem({ brk, at, open, onToggle }: { brk: BreakSuggestion; at: number; open: boolean; onToggle: () => void }) {
  return (
    <li className="run-item opt" aria-label={`Optional break at ${brk.spot.name}`}>
      <span className="node opt" aria-hidden="true">
        <Icon name="baby" size={16} />
      </span>
      <div className="run-main">
        <button className="run-title" onClick={onToggle} aria-expanded={open}>
          <span className="what">{brk.spot.name}</span>
          <span className="when">{formatClock(at)}</span>
        </button>
        <div className="run-meta">
          Optional · mile {Math.round(brk.mile)} · Brody break, {BREAK_MIN} min
        </div>
        {open && (
          <div className="stop-card">
            <div className="tiles2">
              <Tile
                tile={{
                  key: "spot",
                  icon: "pin",
                  value: brk.spot.name,
                  lines: [`${formatHoursUnit(brk.before / 60)} in, ${formatHoursUnit(brk.after / 60)} to go`, brk.spot.note ?? null].filter(Boolean),
                  spot: brk.spot,
                }}
              />
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/** Share of the day's miles the plan expects to be done at this moment. */
function plannedFraction(schedule: DaySchedule, nowAbs: number): number {
  const { stops } = schedule;
  if (nowAbs <= stops[0].departAbs) return 0;
  for (let i = 1; i < stops.length; i += 1) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (nowAbs <= next.arriveAbs) {
      const t = (nowAbs - prev.departAbs) / Math.max(1, next.arriveAbs - prev.departAbs);
      return (prev.mile + Math.max(0, t) * (next.mile - prev.mile)) / schedule.totalMiles;
    }
    if (nowAbs <= next.departAbs) return next.mile / schedule.totalMiles;
  }
  return 1;
}
