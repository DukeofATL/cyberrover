import type { DayId, TripPlan } from "../engine";
import { haversine } from "../conditions/geo";
import type { LatLon } from "../conditions/types";
import { plannedAbsAtMile, type DaySchedule } from "./schedule";

/**
 * Plan against actual from one GPS fix: how far along today's route the truck is,
 * when the plan expected it there, and the arrival that gap implies.
 * Works offline. No traffic data, only the phone's position and clock.
 */
export interface TrackFix {
  point: LatLon;
  /** Engine absolute minutes for the fix time. */
  nowAbs: number;
  accuracyMeters?: number;
}

export interface TrackReading {
  dayId: DayId;
  /** Miles along the day's route. */
  mile: number;
  fraction: number;
  /** Straight-line miles off the route outline. The outline is coarse, so 25 or more means "not on today's route". */
  offRouteMiles: number;
  onRoute: boolean;
  plannedAbs: number;
  /** Positive means behind the plan. */
  gapMinutes: number;
  projectedArriveAbs: number;
  plannedArriveAbs: number;
}

export const OFF_ROUTE_MILES = 25;

function project(point: LatLon, a: LatLon, b: LatLon): { t: number; miles: number } {
  const latScale = 69.093;
  const lonScale = latScale * Math.cos((point.lat * Math.PI) / 180);
  const bx = (b.lon - a.lon) * lonScale;
  const by = (b.lat - a.lat) * latScale;
  const px = (point.lon - a.lon) * lonScale;
  const py = (point.lat - a.lat) * latScale;
  const len2 = bx * bx + by * by;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
  const near = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
  return { t, miles: haversine(point, near) };
}

export function readTrack(schedule: DaySchedule, fix: TrackFix): TrackReading {
  const { line, lineMiles } = schedule;
  let best = { mile: 0, off: Infinity };
  for (let i = 1; i < line.length; i += 1) {
    const hit = project(fix.point, line[i - 1], line[i]);
    if (hit.miles < best.off) {
      best = { mile: lineMiles[i - 1] + hit.t * (lineMiles[i] - lineMiles[i - 1]), off: hit.miles };
    }
  }
  const total = schedule.totalMiles;
  const mile = Math.max(0, Math.min(total, best.mile));
  const plannedAbs = plannedAbsAtMile(schedule, mile);
  const gap = fix.nowAbs - plannedAbs;
  const plannedArrive = schedule.stops[schedule.stops.length - 1].arriveAbs;
  return {
    dayId: schedule.dayId,
    mile,
    fraction: total > 0 ? mile / total : 0,
    offRouteMiles: best.off,
    onRoute: best.off < OFF_ROUTE_MILES,
    plannedAbs,
    gapMinutes: gap,
    projectedArriveAbs: plannedArrive + gap,
    plannedArriveAbs: plannedArrive,
  };
}

/** The drive day that covers this moment, or the next one coming up. */
export function activeDay(plan: TripPlan, nowAbs: number): DayId {
  for (const day of plan.days) {
    if (nowAbs <= day.arriveAbs.worst + 120) return day.id;
  }
  return plan.days[plan.days.length - 1].id;
}

/** Short status for a gap: on plan within 10 minutes either way. */
export function gapWords(gapMinutes: number): string {
  const rounded = Math.round(Math.abs(gapMinutes));
  if (rounded <= 10) return "On plan";
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  const amount = h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m} min`;
  return gapMinutes > 0 ? `${amount} behind` : `${amount} ahead`;
}
