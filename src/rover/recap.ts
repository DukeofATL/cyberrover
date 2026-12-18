import { tripAbs } from "../conditions/time";
import type { LogEntry } from "./log";
import type { DaySchedule } from "./schedule";

export interface DayRecap {
  arriveAbs: number;
  planArriveAbs: number;
  /** Minutes behind plan at arrival; negative is ahead. */
  arriveGap: number;
  departAbs: number | null;
  planDepartAbs: number;
  /** Charge on arrival in whole percent, when it was logged. */
  arrivePct: number | null;
  planArrivePct: number;
  /** From the truck's odometer at departure and arrival, when both were logged. */
  miles: number | null;
  planMiles: number;
  charges: number;
  planCharges: number;
  /** Door to door, minutes. */
  roadMinutes: number | null;
  planRoadMinutes: number;
}

/**
 * The day's recap, once its arrival is logged: time, charge and miles against the plan.
 * Uses the log entries from four hours before the planned start to eight hours after the planned arrival.
 */
export function dayRecap(schedule: DaySchedule, entries: LogEntry[]): DayRecap | null {
  const first = schedule.stops[0];
  const last = schedule.stops[schedule.stops.length - 1];
  const planDepartAbs = schedule.day.departAbs;
  const lo = planDepartAbs - 240;
  const hi = last.arriveAbs + 480;
  const day = entries
    .map((e) => ({ e, abs: tripAbs(new Date(e.at)) }))
    .filter(({ abs }) => Number.isFinite(abs) && abs >= lo && abs <= hi)
    .sort((a, b) => a.abs - b.abs);
  const arrive = [...day].reverse().find(({ e }) => e.kind === "arrive");
  if (!arrive) return null;
  const depart = day.find(({ e, abs }) => e.kind === "depart" && abs < arrive.abs) ?? null;
  const charges = day.filter(({ e, abs }) => e.kind === "charge" && /^plugged in/i.test(e.text) && abs <= arrive.abs).length;
  const odoStart = depart?.e.odoMi;
  const odoEnd = arrive.e.odoMi;
  const miles = odoStart != null && odoEnd != null && odoEnd >= odoStart ? odoEnd - odoStart : null;
  return {
    arriveAbs: arrive.abs,
    planArriveAbs: last.arriveAbs,
    arriveGap: Math.round(arrive.abs - last.arriveAbs),
    departAbs: depart?.abs ?? null,
    planDepartAbs,
    arrivePct: arrive.e.soc != null ? Math.round(arrive.e.soc * 100) : null,
    planArrivePct: Math.round(last.arriveSoc * 100),
    miles: miles != null ? Math.round(miles) : null,
    planMiles: Math.round(schedule.totalMiles),
    charges,
    planCharges: schedule.stops.filter((s) => s.kind === "charge" || s.kind === "work").length,
    roadMinutes: depart ? Math.round(arrive.abs - depart.abs) : null,
    planRoadMinutes: Math.round(last.arriveAbs - (first.kind === "depart" ? planDepartAbs : first.arriveAbs)),
  };
}

export function gapPhrase(gap: number): string {
  const m = Math.abs(Math.round(gap));
  if (m <= 10) return "on plan";
  const span = m >= 90 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m} min`;
  return gap > 0 ? `${span} behind plan` : `${span} ahead of plan`;
}

export function hoursWords(minutes: number): string {
  const m = Math.round(minutes);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
export function countWords(n: number, one: string, many: string): string {
  return `${n >= 0 && n <= 9 ? WORDS[n] : n} ${n === 1 ? one : many}`;
}

/** The recap as one short text for the family. */
export function recapText(r: DayRecap, place: string, clock: (abs: number) => string): string {
  const parts = [`Arrived ${place} at ${clock(r.arriveAbs)}, ${gapPhrase(r.arriveGap)}.`];
  const facts: string[] = [];
  if (r.miles != null) facts.push(`${r.miles} miles`);
  if (r.roadMinutes != null) facts.push(`${hoursWords(r.roadMinutes)} on the road`);
  facts.push(countWords(r.charges, "charge stop", "charge stops"));
  parts.push(`${facts.join(", ")}.`.replace(/^./, (c) => c.toUpperCase()));
  if (r.arrivePct != null) parts.push(`The truck pulled in at ${r.arrivePct}%.`);
  return parts.join(" ");
}
