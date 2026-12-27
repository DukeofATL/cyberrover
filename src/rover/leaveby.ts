import type { DaySchedule } from "./schedule";

/** The nudge shows from this many minutes before the planned departure. */
export const LEAVE_LEAD_MIN = 30;
/** And stays up this long after it, until the truck is rolling. */
export const LEAVE_TAIL_MIN = 20;

export interface LeaveTruck {
  soc: number | null;
  chargeLimit: number | null;
  charging: string | null;
  minutesToLimit: number | null;
}

export interface LeaveBy {
  leaveAbs: number;
  /** Minutes until the planned departure; negative once it has passed. */
  minutesToGo: number;
  /** Planned charge at departure, in whole percent. */
  planPct: number;
  truckPct: number | null;
  /** One line on the truck's charge against the plan. */
  chargeLine: string;
  chargeTone: "ok" | "watch";
  first: { name: string; mile: number; atAbs: number; arrivePct: number } | null;
}

/**
 * The leave-by card: from 30 minutes before the day's departure until 20 minutes after it,
 * unless the truck is already rolling. Says whether the charge is where the plan needs it, and where the first stop is.
 */
export function leaveBy(schedule: DaySchedule, departAbs: number, nowAbs: number, truck: LeaveTruck | null, rolledMiles: number | null): LeaveBy | null {
  const minutesToGo = Math.round(departAbs - nowAbs);
  if (minutesToGo > LEAVE_LEAD_MIN || minutesToGo < -LEAVE_TAIL_MIN) return null;
  if (rolledMiles != null && rolledMiles > 1) return null;
  const start = schedule.stops[0];
  const planPct = Math.round(start.departSoc * 100);
  const truckPct = truck?.soc != null ? Math.round(truck.soc) : null;

  let chargeLine = `Plan leaves at ${planPct}%.`;
  let chargeTone: "ok" | "watch" = "ok";
  if (truckPct != null) {
    const short = planPct - truckPct;
    const charging = truck?.charging === "Charging" || truck?.charging === "Starting";
    if (truck?.chargeLimit != null && truck.chargeLimit < planPct - 1 && truckPct < planPct - 1) {
      chargeLine = `Truck at ${truckPct}%, and its charge limit is ${Math.round(truck.chargeLimit)}%. Plan leaves at ${planPct}%.`;
      chargeTone = "watch";
    } else if (short > 2 && charging && truck?.minutesToLimit != null && truck.minutesToLimit > 0) {
      chargeLine = `Truck at ${truckPct}% and charging, about ${Math.round(truck.minutesToLimit)} min to its limit. Plan leaves at ${planPct}%.`;
      chargeTone = truck.minutesToLimit > Math.max(minutesToGo, 0) + 10 ? "watch" : "ok";
    } else if (short > 2) {
      chargeLine = `Truck at ${truckPct}%, ${short} points under the plan's ${planPct}%.`;
      chargeTone = "watch";
    } else {
      chargeLine = `Truck at ${truckPct}%. Plan leaves at ${planPct}%.`;
    }
  }

  const next = schedule.stops.find((s) => s.kind !== "depart") ?? null;
  const first = next ? { name: next.name, mile: next.mile, atAbs: next.arriveAbs, arrivePct: Math.round(next.arriveSoc * 100) } : null;
  return { leaveAbs: departAbs, minutesToGo, planPct, truckPct, chargeLine, chargeTone, first };
}
