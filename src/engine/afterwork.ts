import corridorJson from "../data/corridor-chargers.json";
import { OVERHEAD_MIN, PACK_KWH, SOC_MAX, SOC_TARGET, TAPER_SHARE } from "./model";
import { chargeMinutes } from "./soc";

/**
 * Thursday's fixed work window (LIVE at Santee). The truck parks for the window whatever the battery says,
 * charges with whatever time that gives, and the stops after it are planned from the charge it leaves with.
 */

/** Minutes Nate wants in place before LIVE starts: Wi-Fi up, laptop open. */
export const SETUP_MIN = 15;
/** Shortest stop at the work charger: pull in, plug in, settle. */
export const MIN_PARK_MIN = 10;
/** Parked time is free time, so it charges past 80%, but not into the slowest part of the taper. */
export const PARKED_FILL_MAX = 0.9;

/** Charge level after `minutes` parked at a charger: full speed to 80%, tapered above it, less pull-in time. */
export function chargeAfter(arrive: number, minutes: number, kw: number, cap = PARKED_FILL_MAX): number {
  let left = Math.max(0, minutes - OVERHEAD_MIN);
  if (left <= 0 || arrive >= cap) return arrive;
  let soc = arrive;
  if (soc < SOC_MAX) {
    const fastMin = ((SOC_MAX - soc) * PACK_KWH) / kw * 60;
    if (left <= fastMin) return Math.min(cap, soc + ((left / 60) * kw) / PACK_KWH);
    soc = SOC_MAX;
    left -= fastMin;
  }
  return Math.min(cap, soc + ((left / 60) * kw * TAPER_SHARE) / PACK_KWH);
}

export interface AfterStop {
  /** Miles past the work stop. */
  mile: number;
  /** Corridor charger id, when the stop is a named one. */
  id: string | null;
  arrive: number;
  depart: number;
  minutes: number;
}

export interface AfterPlan {
  stops: AfterStop[];
  endSoc: number;
  lowest: number;
  chargeMinutes: number;
}

/** Named Superchargers along a leg, in route miles from the leg's start. */
export function corridorMiles(fromNode: string, legMiles: number): { id: string; mile: number }[] {
  return (corridorJson as { chargers: { id: string; from: string; route_mile: number }[] }).chargers
    .filter((c) => c.from === fromNode && c.route_mile >= 5 && c.route_mile <= legMiles - 5)
    .map((c) => ({ id: c.id, mile: c.route_mile }))
    .sort((a, b) => a.mile - b.mile);
}

/**
 * Stops from the work charger to the hotel. Each hop goes to the furthest named charger the truck reaches with
 * 20% left. A stop that can then reach the hotel charges just enough for it; otherwise it charges to 80%, the
 * fast range, and goes on. Up to 90% is worth it to skip a stop. With no named chargers it falls back on evenly spaced stops Tesla picks.
 */
export function planAfterWork(args: {
  departSoc: number;
  miles: number;
  eff: number;
  kw: number;
  chargers: { id: string | null; mile: number }[];
}): AfterPlan {
  const { miles, eff, kw } = args;
  const use = (from: number, to: number) => (to - from) / eff / PACK_KWH;
  let candidates = args.chargers.filter((c) => c.mile > 0 && c.mile < miles - 1);
  if (candidates.length === 0) {
    // Every 60 miles, so a hop is never longer than the pack allows.
    candidates = [];
    for (let m = 60; m < miles - 20; m += 60) candidates.push({ id: null, mile: m });
  }
  const stops: AfterStop[] = [];
  let pos = 0;
  let soc = args.departSoc;
  let lowest = Infinity;
  for (let guard = 0; guard < 12; guard += 1) {
    if (soc - use(pos, miles) >= SOC_TARGET - 1e-6) break;
    const ahead = candidates.filter((c) => c.mile > pos + (stops.length === 0 ? 0 : 1));
    if (ahead.length === 0) break;
    const reachable = ahead.filter((c) => soc - use(pos, c.mile) >= SOC_TARGET - 1e-6);
    // Nothing in reach at 20%: take the nearest and let the low-charge flag say so.
    const next = reachable.length > 0 ? reachable[reachable.length - 1] : ahead[0];
    const arrive = soc - use(pos, next.mile);
    lowest = Math.min(lowest, arrive);
    const needEnd = SOC_TARGET + use(next.mile, miles);
    const depart = Math.max(arrive, needEnd <= 0.9 ? needEnd : SOC_MAX);
    stops.push({ mile: next.mile, id: next.id, arrive, depart, minutes: chargeMinutes(arrive, depart, kw) });
    pos = next.mile;
    soc = depart;
  }
  const endSoc = soc - use(pos, miles);
  lowest = Math.min(lowest, endSoc);
  return { stops, endSoc, lowest, chargeMinutes: stops.reduce((sum, s) => sum + s.minutes, 0) };
}
