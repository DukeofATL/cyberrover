/**
 * The truck's own numbers in the plan, so Rover stops guessing once the truck is linked:
 * - the charge a day starts with, read from the truck before it leaves, or carried back to the start
 *   from a reading on the road when no charging stop has happened yet that day;
 * - the miles per kWh the truck has actually driven, learned from its readings and the log.
 * Nothing here is saved into the plan settings: it's laid over them each time the plan is built.
 */
import { DAY_ORDER, dayScenario, type DayId, type PlanInput } from "../engine";
import { PACK_KWH, SCENARIOS } from "../engine/model";
import type { DaySchedule } from "../rover/schedule";
import type { TrackReading } from "../rover/tracking";
import type { LogEntry } from "../rover/log";
import type { TruckReading } from "./client";

const HIST_KEY = "cyberrover-truck-history-v1";
/**
 * What the truck showed on Dec 16 2026 on Self-Driving Hurry at about 76 mph: 10% over 23 miles, roughly 1.9 mi/kWh.
 * Rover plans with it until it has learned the truck's own figure from 40 miles of readings.
 */
export const TRIP_OBSERVED_MI_PER_KWH = 1.9;
const HIST_MAX = 600;

export interface HistPoint {
  at: number;
  /** Percent, 0–100. */
  soc: number;
  odo: number;
}

export function readHistory(): HistPoint[] {
  try {
    const raw = localStorage.getItem(HIST_KEY);
    return raw ? (JSON.parse(raw) as HistPoint[]) : [];
  } catch {
    return [];
  }
}

/** Keep each fresh truck reading that has a charge and an odometer, for learning real efficiency. */
export function recordReading(r: TruckReading | null): void {
  if (!r || r.at == null || r.soc == null || r.odometerMi == null) return;
  const hist = readHistory();
  if (hist.some((p) => p.at === r.at)) return;
  hist.push({ at: r.at, soc: r.soc, odo: r.odometerMi });
  hist.sort((a, b) => a.at - b.at);
  try {
    localStorage.setItem(HIST_KEY, JSON.stringify(hist.slice(-HIST_MAX)));
  } catch {
    /* storage full or private mode */
  }
}

/** Log entries that carried the truck's charge and odometer count as readings too. */
export function pointsFromLog(log: LogEntry[]): HistPoint[] {
  return log
    .filter((e) => e.soc != null && e.odoMi != null)
    .map((e) => ({ at: Date.parse(e.at), soc: e.soc! * 100, odo: e.odoMi! }))
    .filter((p) => Number.isFinite(p.at));
}

/**
 * Miles per kWh over the most recent driving (up to 300 miles), from pairs of readings where the charge only went down.
 * A pair that hides a charge in between shows an impossible efficiency and is skipped. Null under 40 miles of evidence.
 */
export function learnedEfficiency(points: HistPoint[]): { miPerKwh: number; miles: number } | null {
  const sorted = [...points].sort((a, b) => a.at - b.at);
  let miles = 0;
  let kwh = 0;
  for (let i = sorted.length - 1; i > 0 && miles < 300; i -= 1) {
    const a = sorted[i - 1];
    const b = sorted[i];
    const dMi = b.odo - a.odo;
    const dSoc = a.soc - b.soc;
    if (dMi <= 0.1 || dMi > 400 || dSoc < 0) continue;
    // Short pairs can show no drop through rounding; they count once enough of them add up.
    if (dSoc > 0) {
      const implied = dMi / ((dSoc / 100) * PACK_KWH);
      if (implied < 1.2 || implied > 4) continue;
    } else if (dMi > 5) continue;
    miles += dMi;
    kwh += (dSoc / 100) * PACK_KWH;
  }
  if (miles < 40 || kwh <= 0) return null;
  return { miPerKwh: miles / kwh, miles };
}

const MI_TO_START = 3;

function distMi(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

/** A reading worth planning from: fresh, or a parked, sleeping truck's last one within 12 hours (it holds its charge). */
export function usableReading(r: TruckReading | null, now: number): r is TruckReading {
  if (!r || r.at == null || r.soc == null) return false;
  const age = now - r.at;
  if (age < 15 * 60_000) return true;
  return r.state === "asleep" && age < 12 * 3600_000;
}

export interface TruckTruth {
  startSocByDay?: Partial<Record<DayId, number>>;
  liveAnchor?: { dayId: DayId; mile: number; soc: number };
  efficiencyScale?: number;
  /** What Rover did with the truck's numbers, in words, for the truck row. */
  notes: string[];
}

/**
 * The truck's numbers for the plan.
 * `schedules` are the plan's days before any truck numbers: only their route and stops are used.
 */
export function truckTruth(args: {
  input: PlanInput;
  reading: TruckReading | null;
  now: number;
  nowAbs: number;
  schedules: Record<DayId, DaySchedule>;
  track: TrackReading | null;
  points: HistPoint[];
}): TruckTruth {
  const notes: string[] = [];
  const out: TruckTruth = { notes };
  const learned = learnedEfficiency(args.points);
  if (learned) {
    out.efficiencyScale = learned.miPerKwh / SCENARIOS.BASE.eff;
    notes.push(`Planning at ${learned.miPerKwh.toFixed(2)} mi/kWh, what the truck has driven over the last ${Math.round(learned.miles)} mi.`);
  } else {
    out.efficiencyScale = TRIP_OBSERVED_MI_PER_KWH / SCENARIOS.BASE.eff;
    notes.push(`Planning at ${TRIP_OBSERVED_MI_PER_KWH} mi/kWh, what the truck showed Wednesday night at Hurry speeds, until Rover learns from today's driving.`);
  }
  const scale = out.efficiencyScale ?? 1;
  const r = args.reading;
  if (!usableReading(r, args.now)) return out;
  const soc = r.soc! / 100;

  // Parked at a day's start before it leaves: that day starts at the truck's charge.
  if (r.lat != null && r.lon != null) {
    for (const id of DAY_ORDER) {
      const sched = args.schedules[id];
      const start = sched.stops[0];
      if (!start.point) continue;
      const near = distMi({ lat: r.lat, lon: r.lon }, start.point) <= MI_TO_START;
      const departAbs = sched.day.departAbs;
      if (near && args.nowAbs >= departAbs - 16 * 60 && args.nowAbs <= departAbs + 120) {
        out.startSocByDay = { [id]: soc };
        notes.push(`${id === "WED" ? "Leaving home" : "Leaving the hotel"} at the truck's ${Math.round(r.soc!)}%, read just now.`);
        return out;
      }
    }
  }

  // On the road before any charging stop: carry the truck's charge back to the start of the day.
  const t = args.track;
  if (t && t.onRoute && t.mile > 1) {
    const sched = args.schedules[t.dayId];
    const charged = sched.stops.some((s) => (s.kind === "charge" || s.kind === "work") && s.mile < t.mile - 0.5);
    if (!charged) {
      const eff = SCENARIOS[dayScenario(args.input, t.dayId)].eff * scale;
      const used = t.mile / eff / PACK_KWH;
      out.startSocByDay = { [t.dayId]: Math.min(1, soc + used) };
      notes.push(`Planned from the truck's ${Math.round(r.soc!)}% at mile ${Math.round(t.mile)}.`);
    } else {
      out.liveAnchor = { dayId: t.dayId, mile: t.mile, soc };
      notes.push(`Everything ahead is planned from the truck's ${Math.round(r.soc!)}% at mile ${Math.round(t.mile)}.`);
    }
  }
  return out;
}
