import { PACK_KWH, SOC_FLOOR, SOC_MAX, SOC_TARGET } from "./model";

/**
 * State of charge along one day, stop by stop.
 *
 * The engine only reports the hotel arrival (`arrivalSoc`) and a day minimum built from leg ends.
 * This walks the same day through each stop the schedule shows, with the same pack, efficiency
 * and charge rules the engine and the route sketch use:
 *
 * - Driving uses `miles / efficiency` kWh out of a PACK_KWH pack, leg by leg.
 * - A charge stop followed by another charge stop charges to SOC_MAX (the sketch's 80%).
 * - The last charge stop before a leg end (the hotel or the Florence work stop) charges just enough
 *   to arrive at SOC_TARGET, capped at SOC_MAX. That is the engine's own charge total, so the hotel
 *   arrival here matches `DayPlan.arrivalSoc` whenever the stops can carry it.
 * - A stop the engine gives no charge minutes adds nothing.
 * - The work stop charges to SOC_MAX, as the engine's Florence block does.
 *
 * Nothing here changes the plan: it only reads it.
 */

export interface SocLeg {
  /** Miles from the day's start where this leg ends. */
  endMile: number;
  /** Miles per kWh on this leg. */
  eff: number;
}

export interface SocStopIn {
  mile: number;
  kind: "charge" | "work";
  /** Engine charge minutes for the stop. Zero means the plan doesn't charge here. */
  minutes: number;
}

export interface SocStopOut {
  arrive: number;
  depart: number;
}

export interface SocTrace {
  stops: SocStopOut[];
  /** State of charge at the end of the day. */
  end: number;
  /** Lowest arrival anywhere in the day: a stop or the end. */
  lowest: number;
  /** Index into `stops` of the lowest arrival, or -1 when it's the end of the day. */
  lowestIndex: number;
}

/** kWh used driving from one mile mark to another, leg by leg. */
export function kwhBetween(legs: SocLeg[], from: number, to: number): number {
  let kwh = 0;
  let start = 0;
  for (const leg of legs) {
    const lo = Math.max(from, start);
    const hi = Math.min(to, leg.endMile);
    if (hi > lo) kwh += (hi - lo) / leg.eff;
    start = leg.endMile;
  }
  // Past the last leg end (rounding), keep using the last efficiency.
  const last = legs[legs.length - 1];
  if (last && to > last.endMile) kwh += (to - Math.max(from, last.endMile)) / last.eff;
  return kwh;
}

export function traceSoc(args: { startSoc: number; legs: SocLeg[]; totalMiles: number; stops: SocStopIn[] }): SocTrace {
  const { legs, stops, totalMiles } = args;
  const legEnds = legs.map((leg) => leg.endMile);
  /** The next point the truck must reach before it can charge again: a leg end or the next charging stop. */
  const nextTarget = (i: number): { mile: number; isStop: boolean } => {
    const here = stops[i].mile;
    const nextStop = stops.slice(i + 1).find((s) => s.minutes > 0 || s.kind === "work");
    const legEnd = legEnds.find((m) => m > here + 0.01) ?? totalMiles;
    if (nextStop && nextStop.mile < legEnd - 0.01) return { mile: nextStop.mile, isStop: nextStop.kind !== "work" };
    return { mile: legEnd, isStop: false };
  };
  const out: SocStopOut[] = [];
  let soc = args.startSoc;
  let at = 0;
  let lowest = Infinity;
  let lowestIndex = -1;
  stops.forEach((stop, i) => {
    soc -= kwhBetween(legs, at, stop.mile) / PACK_KWH;
    at = stop.mile;
    const arrive = soc;
    if (arrive < lowest) {
      lowest = arrive;
      lowestIndex = i;
    }
    let depart = arrive;
    if (stop.kind === "work") {
      depart = Math.max(arrive, SOC_MAX);
    } else if (stop.minutes > 0) {
      const target = nextTarget(i);
      const want = target.isStop ? SOC_MAX : SOC_TARGET + kwhBetween(legs, stop.mile, target.mile) / PACK_KWH;
      depart = Math.max(arrive, Math.min(SOC_MAX, want));
    }
    soc = depart;
    out.push({ arrive, depart });
  });
  soc -= kwhBetween(legs, at, totalMiles) / PACK_KWH;
  if (soc < lowest) {
    lowest = soc;
    lowestIndex = -1;
  }
  return { stops: out, end: soc, lowest, lowestIndex };
}

/** Where a charge level sits against the plan's lines. */
export function socBand(soc: number): "ok" | "under-buffer" | "under-floor" {
  if (soc < SOC_FLOOR - 1e-4) return "under-floor";
  if (soc < SOC_TARGET - 1e-4) return "under-buffer";
  return "ok";
}

export { SOC_FLOOR, SOC_MAX, SOC_TARGET };
