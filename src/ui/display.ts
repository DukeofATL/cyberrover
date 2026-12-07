import graphJson from "../data/trip-graph.json";
import {
  DAY_META,
  DAY_ORDER,
  LIMIT_HOURS,
  PACK_KWH,
  SCENARIOS,
  type ChoiceDayId,
  type DayId,
  type DayPlan,
  type ScenarioId,
} from "../engine/model";
import { dayTone, formatClock, formatDuration, formatPercent } from "../engine";

export { formatClock, formatDuration, formatPercent, dayTone };

const LIMIT_LABEL = "8:30";

interface SketchStop {
  name: string;
  route_mile: number;
  arrive_soc: number;
  charge_to_soc: number;
}

interface GraphLeg {
  id: string;
  miles: number;
  planned_stops_detail?: { base?: SketchStop[]; cold?: SketchStop[] };
}

const legs = new Map((graphJson as { legs: GraphLeg[] }).legs.map((leg) => [leg.id, leg]));

export type Tone = "ok" | "warn" | "fail";
export type StatusWord = "CLEAR" | "WATCH" | "NO-GO";

export interface TimelineNode {
  key: string;
  kind: "origin" | "charger" | "hotel" | "work" | "destination";
  name: string;
  time: number;
  socIn: number | null;
  socOut: number | null;
  durationMin: number | null;
  night: boolean;
  work: boolean;
}

export function hmm(hours: number): string {
  return formatDuration(hours * 60);
}

export function wholeMiles(miles: number): string {
  return `${Math.round(miles)}`;
}

export function signedMiles(miles: number): string {
  const n = Math.round(miles);
  if (n > 0) return `+${n} mi`;
  if (n < 0) return `${n} mi`;
  return "0 mi";
}

export function signedHmm(minutes: number): string {
  if (Math.abs(minutes) < 0.5) return "0:00";
  const sign = minutes > 0 ? "+" : "−";
  return `${sign}${formatDuration(Math.abs(minutes))}`;
}

export function statusWord(day: DayPlan): StatusWord {
  const tone = dayTone(day);
  if (tone === "fail") return "NO-GO";
  if (tone === "warn") return "WATCH";
  return "CLEAR";
}

export function limitLine(day: DayPlan): string {
  const delta = LIMIT_HOURS * 60 - day.driveMinutes.likely;
  if (delta >= -0.5 && delta < 0) return `0:00 over ${LIMIT_LABEL}`;
  if (delta >= 0) return `${formatDuration(delta)} under ${LIMIT_LABEL}`;
  return `${formatDuration(-delta)} over ${LIMIT_LABEL}`;
}

export function breachLine(day: DayPlan): string | null {
  const over = day.driveMinutes.likely - LIMIT_HOURS * 60;
  if (over <= 0.5) return null;
  return `${day.weekday} breaks 8.5 h by ${formatDuration(over)}`;
}

export function shiftClock(hm: string, delta: number): string {
  const [h, m] = hm.split(":").map(Number);
  const total = Math.max(0, Math.min(23 * 60 + 45, h * 60 + m + delta));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const NEXT: Record<DayId, DayId | null> = {
  WED: "THU",
  THU: "FRI",
  FRI: "MON",
  MON: "TUE",
  TUE: "WEDR",
  WEDR: null,
};

export function nextDriveDay(id: DayId): DayId | null {
  return NEXT[id];
}

export function decisionDay(focus: DayId): ChoiceDayId {
  if (focus === "FRI") return "THU";
  if (focus === "WEDR") return "TUE";
  return focus;
}

export function deadlineFallback(day: ChoiceDayId): string {
  switch (day) {
    case "WED":
      return "Tonight's stop · decide before leaving Deerfield Beach";
    case "THU":
      return "Tonight's stop · decide by 2:30 PM at Florence";
    case "MON":
      return "Tonight's stop · decide before leaving Bethany";
    case "TUE":
      return "Tonight's stop · decide before the Tuesday departure";
  }
}

export function solLabel(id: DayId): string {
  const n = DAY_ORDER.indexOf(id) + 1;
  return `DAY ${n} · ${DAY_META[id].shortLabel.toUpperCase()}`;
}

export function alertAction(ruleId: string, title: string): string {
  switch (ruleId) {
    case "DAYLIGHT_FIELDS":
      return "Walk Nash before you leave";
    case "SOFT_LIMIT_8_5H":
      return title.toLowerCase().includes("close") ? "Keep a cushion under 8:30" : "Choose a shorter overnight";
    case "FRIDAY_EARLY_LOCK":
      return "Protect the Friday arrival";
    case "SOC_FLOOR":
      return "Add charge before you arrive";
    case "TUESDAY_SECOND_HOTEL":
      return "Plan the extra hotel night";
    case "HOME_AFTER_DARK":
      return "Expect a dark arrival home";
    default:
      return title;
  }
}

export function alertDetail(day: DayPlan, ruleId: string): string {
  if (ruleId === "DAYLIGHT_FIELDS") {
    return `Nash's field walk lands at ${formatClock(day.fieldAbs)}. Daylight ends at ${formatClock(day.sunset)}.`;
  }
  if (ruleId === "SOFT_LIMIT_8_5H") {
    return `${day.weekday} drive is ${hmm(day.driveHours.likely)}. The limit is ${LIMIT_LABEL}.`;
  }
  if (ruleId === "SOC_FLOOR") {
    return `Lowest charge on this day is ${formatPercent(day.minSoc)}.`;
  }
  if (ruleId === "HOME_AFTER_DARK") {
    return `Arrive ${formatClock(day.arriveAbs.likely)}. Sunset is ${formatClock(day.sunset)}.`;
  }
  if (ruleId === "FRIDAY_EARLY_LOCK") {
    const rest = day.restHoursBefore == null ? "" : ` Rest before departure is ${formatDuration(day.restHoursBefore * 60)}.`;
    return `Arrive Bethany ${formatClock(day.arriveAbs.likely)}.${rest}`;
  }
  if (ruleId === "TUESDAY_SECOND_HOTEL") {
    return "No second-hotel option stays inside 8:30 of driving from this stop.";
  }
  return `${day.weekday} drive is ${hmm(day.driveHours.likely)}.`;
}

export function energyKwh(miles: number, scenario: ScenarioId): number {
  return miles / SCENARIOS[scenario].eff;
}

function clockOf(abs: number): number {
  return ((abs % 1440) + 1440) % 1440;
}

function isNightClock(abs: number, sunrise: number, sunset: number): boolean {
  const clock = clockOf(abs);
  return clock >= sunset || clock < sunrise;
}

function sketchList(leg: GraphLeg | undefined, scenario: ScenarioId): SketchStop[] {
  if (!leg?.planned_stops_detail) return [];
  return (scenario === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base) ?? [];
}

function matchSketch(stopName: string, list: SketchStop[]): SketchStop | undefined {
  const bare = stopName.replace(/ \(live work\)$/, "");
  return list.find((item) => item.name === bare || bare.startsWith(item.name) || item.name.startsWith(bare));
}

export function buildTimeline(day: DayPlan, scenario: ScenarioId): TimelineNode[] {
  const nodes: TimelineNode[] = [
    {
      key: "origin",
      kind: "origin",
      name: day.fromName,
      time: day.departAbs,
      socIn: null,
      socOut: null,
      durationMin: null,
      night: isNightClock(day.departAbs, day.sunrise, day.sunset),
      work: false,
    },
  ];

  let time = day.departAbs;
  let currentLeg = "";
  let driven = 0;

  for (const stop of day.stops) {
    const leg = legs.get(stop.legId);
    if (stop.legId !== currentLeg) {
      currentLeg = stop.legId;
      driven = 0;
    }
    if (stop.kind === "work") {
      nodes.push({
        key: `work-${stop.legId}`,
        kind: "work",
        name: stop.name.replace(/\s*\(live work(?: stop)?\)/g, "").trim(),
        time,
        socIn: null,
        socOut: null,
        durationMin: day.florenceChargeMinutes,
        night: isNightClock(time, day.sunrise, day.sunset),
        work: true,
      });
      time += day.florenceChargeMinutes;
      continue;
    }
    const detail = matchSketch(stop.name, sketchList(leg, scenario));
    const miles = leg?.miles ?? 0;
    const drive = miles > 0 && day.miles > 0 ? (miles / day.miles) * day.driveMinutes.likely : 0;
    const frac = detail && miles > 0 ? Math.min(1, Math.max(0, detail.route_mile / miles)) : 0.5;
    const step = Math.max(0, drive * frac - driven);
    driven = drive * frac;
    time += step;
    const delta = detail ? Math.max(0, detail.charge_to_soc - detail.arrive_soc) : 0;
    const duration = detail ? (delta * PACK_KWH) / SCENARIOS[scenario].chargeKw * 60 + 5 : null;
    nodes.push({
      key: `${stop.legId}-${stop.name}`,
      kind: "charger",
      name: stop.name,
      time,
      socIn: detail?.arrive_soc ?? null,
      socOut: detail?.charge_to_soc ?? null,
      durationMin: duration,
      night: isNightClock(time, day.sunrise, day.sunset),
      work: false,
    });
    if (duration) time += duration;
  }

  nodes.push({
    key: "destination",
    kind: day.id === "FRI" ? "destination" : "hotel",
    name: day.toName,
    time: day.arriveAbs.likely,
    socIn: day.arrivalSoc,
    socOut: null,
    durationMin: null,
    night: isNightClock(day.arriveAbs.likely, day.sunrise, day.sunset),
    work: false,
  });
  return nodes;
}

export function easternMinutes(now = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

export function inTripWindow(now = new Date()): boolean {
  const key = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return (key >= "2026-12-16" && key <= "2026-12-18") || (key >= "2026-12-28" && key <= "2026-12-30");
}

export const CHOICE_DAYS: ChoiceDayId[] = ["WED", "THU", "MON", "TUE"];
export const OUTBOUND: DayId[] = ["WED", "THU", "FRI"];
export const RETURN_DAYS: DayId[] = ["MON", "TUE", "WEDR"];
