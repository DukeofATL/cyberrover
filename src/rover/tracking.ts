import { MIN_PARK_MIN, SETUP_MIN } from "../engine/afterwork";
import type { DayId, TripPlan } from "../engine";
import { haversine } from "../conditions/geo";
import type { LatLon } from "../conditions/types";
import { plannedAbsAtMile, type DaySchedule, type ScheduleStop } from "./schedule";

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
  /** Near the route and within six hours of the plan: a gap worth showing. */
  onRoute: boolean;
  /** Near the route but more than six hours off the plan's clock (a different day, or a stale fix). */
  offPlanClock: boolean;
  plannedAbs: number;
  /** Positive means behind the plan, as it affects arrival (a work window can absorb delay). */
  gapMinutes: number;
  /** Positive means behind the plan right here, before any work window absorbs it. */
  rawGapMinutes: number;
  /** Name of the stop the truck is parked at, when it's within a mile and a half of one. */
  parkedAt: string | null;
  projectedArriveAbs: number;
  plannedArriveAbs: number;
}

export const OFF_ROUTE_MILES = 25;
/** A gap bigger than this means the fix belongs to another day, not a delay. */
export const MAX_GAP_MINUTES = 360;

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

/** Within this many miles of a stop, a fix counts as parked there. */
export const PARKED_MILES = 1.5;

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
  let mile = Math.max(0, Math.min(total, best.mile));

  // Parked at a stop: hold the plan's clock through the stop instead of jumping across it.
  const parked = schedule.stops.find(
    (stop) =>
      stop.kind !== "arrive" &&
      (stop.point ? haversine(fix.point, stop.point) <= PARKED_MILES : Math.abs(stop.mile - mile) <= PARKED_MILES),
  );
  let plannedAbs: number;
  if (parked) {
    mile = parked.mile;
    plannedAbs =
      fix.nowAbs < parked.arriveAbs
        ? parked.kind === "depart"
          ? fix.nowAbs // waiting in the driveway before the leave time is not "ahead"
          : parked.arriveAbs
        : fix.nowAbs > parked.departAbs
          ? parked.departAbs
          : fix.nowAbs;
  } else {
    plannedAbs = plannedAbsAtMile(schedule, mile);
  }
  const gap = fix.nowAbs - plannedAbs;
  const plannedArrive = schedule.stops[schedule.stops.length - 1].arriveAbs;

  // A fixed work window (Thursday's LIVE) soaks up delay before it: the truck leaves at the window's end either way.
  let projected = plannedArrive + gap;
  const work = schedule.stops.find((stop) => stop.kind === "work");
  const windowEnd = schedule.day.workArrive?.windowEnd;
  if (work && windowEnd != null && mile < work.mile) {
    const projectedWorkArrive = work.arriveAbs + gap;
    const projectedWorkDepart = Math.max(windowEnd, projectedWorkArrive + MIN_PARK_MIN);
    projected = plannedArrive + (projectedWorkDepart - work.departAbs);
  }
  const effectiveGap = projected - plannedArrive;
  return {
    dayId: schedule.dayId,
    mile,
    fraction: total > 0 ? mile / total : 0,
    offRouteMiles: best.off,
    onRoute: best.off < OFF_ROUTE_MILES && Math.abs(gap) <= MAX_GAP_MINUTES,
    offPlanClock: best.off < OFF_ROUTE_MILES && Math.abs(gap) > MAX_GAP_MINUTES,
    plannedAbs,
    gapMinutes: effectiveGap,
    rawGapMinutes: gap,
    projectedArriveAbs: projected,
    plannedArriveAbs: plannedArrive,
    parkedAt: parked && parked.kind !== "depart" ? parked.name.replace(/\s*\(.*\)$/, "") : parked ? "the start" : null,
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

export interface WorkRisk {
  /** Projected arrival at the work stop with today's gap carried forward. */
  projectedAbs: number;
  windowStart: number;
  /** Minutes of setup margin left; negative means late for the start. */
  marginMinutes: number;
  level: "ok" | "tight" | "late";
  /** Last charge stop still ahead before the work stop, a place to pull over for the call. */
  fallback: ScheduleStop | null;
}

/** Thursday: will the truck be set up at Santee before LIVE starts, given where it is now? */
export function workRisk(schedule: DaySchedule, reading: TrackReading | null): WorkRisk | null {
  const work = schedule.stops.find((stop) => stop.kind === "work");
  const start = schedule.day.workArrive?.windowStart;
  if (!work || start == null) return null;
  const mile = reading?.onRoute ? reading.mile : 0;
  if (mile >= work.mile) return null;
  const gap = reading?.onRoute ? reading.rawGapMinutes : 0;
  const projectedAbs = work.arriveAbs + gap;
  // Margin to the set-up time, SETUP_MIN before LIVE starts, not to the start itself.
  const margin = start - SETUP_MIN - projectedAbs;
  // Suggest a stop to pull over at only if the truck reaches it within 45 minutes of the start.
  const fallback =
    schedule.stops
      .filter(
        (stop) =>
          stop.kind === "charge" &&
          stop.mile > mile + 1 &&
          stop.mile < work.mile &&
          Math.abs(stop.arriveAbs + gap - (start - SETUP_MIN)) <= 45,
      )
      .pop() ?? null;
  return {
    projectedAbs,
    windowStart: start,
    marginMinutes: margin,
    level: margin < 0 ? "late" : margin < 10 ? "tight" : "ok",
    fallback,
  };
}
