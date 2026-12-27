import { OVERHEAD_MIN, PACK_KWH, SOC_FLOOR, SOC_FULL, SOC_MAX, SOC_TARGET, TAPER_SHARE } from "./model";

/**
 * State of charge along one day, stop by stop.
 *
 * Every stop is planned so the next stretch arrives at SOC_TARGET (20%) or better:
 *
 * - Driving uses `miles / efficiency` kWh out of a PACK_KWH pack, leg by leg.
 * - A charge stop followed by another charge stop fills to SOC_MAX (80%), or higher when the gap to
 *   the next stop needs more to arrive at 20%. Above 80% the charger tapers, which `chargeMinutes` prices.
 * - The last charge stop before a leg end (the hotel or the Florence work stop) charges just enough
 *   to arrive at SOC_TARGET.
 * - The work stop fills to SOC_MAX, or higher when the stretch after it needs it.
 * - Nothing charges past SOC_FULL. When even a full pack can't reach the next point at 20%, the
 *   arrival stays under and the day's low-charge flag says so.
 * - A stop given no charge minutes adds nothing.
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
  /** Nate's own charge level for this stop: it fills at least this far, whatever the next stretch needs. */
  minDepart?: number;
}

export interface SocStopOut {
  arrive: number;
  depart: number;
}

/** Minutes at a charger from one level to another: full speed to SOC_MAX, tapered above it, plus pull-in time. */
export function chargeMinutes(arrive: number, depart: number, kw: number): number {
  if (!(depart > arrive + 1e-9)) return 0;
  const fast = Math.max(0, Math.min(depart, SOC_MAX) - arrive) * PACK_KWH;
  const slow = Math.max(0, depart - Math.max(arrive, SOC_MAX)) * PACK_KWH;
  return (fast / kw) * 60 + (slow / (kw * TAPER_SHARE)) * 60 + OVERHEAD_MIN;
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

/**
 * `justEnough`: each charging stop adds only what the stretch after it needs (20% at the next stop), the way the
 * truck's planner splits charging, instead of filling to 80% ahead of another stop. Rover uses it only for a day
 * whose stops sit on named chargers off the engine's miles; the engine and the workbook never do.
 */
export function traceSoc(args: { startSoc: number; legs: SocLeg[]; totalMiles: number; stops: SocStopIn[]; justEnough?: boolean }): SocTrace {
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
    if (stop.kind === "work" || stop.minutes > 0) {
      const target = nextTarget(i);
      const need = SOC_TARGET + kwhBetween(legs, stop.mile, target.mile) / PACK_KWH;
      // A parked work block always fills to 80%: the truck sits there anyway.
      const want = stop.kind === "work" || (!args.justEnough && target.isStop) ? Math.max(SOC_MAX, need) : need;
      depart = Math.max(arrive, Math.min(SOC_FULL, Math.max(want, stop.minDepart ?? 0)));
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

export { SOC_FLOOR, SOC_FULL, SOC_MAX, SOC_TARGET };

/**
 * Charge stop miles for a day: the route sketch's stops, plus one more in the middle of the widest gap
 * for each stop the engine's count calls for and the sketch doesn't name. The schedule places its
 * "Tesla picks" stops the same way, so the two agree mile for mile.
 */
export function fillStopMiles(sketch: number[], totalMiles: number, count: number): number[] {
  const miles = [...sketch];
  while (miles.length < count) {
    const marks = [0, ...[...miles].sort((a, b) => a - b), totalMiles];
    let at = 0;
    let widest = -1;
    for (let i = 1; i < marks.length; i += 1) {
      if (marks[i] - marks[i - 1] > widest) {
        widest = marks[i] - marks[i - 1];
        at = (marks[i] + marks[i - 1]) / 2;
      }
    }
    miles.push(at);
  }
  return miles;
}

/**
 * Stops are sketched for a full battery. Leaving with less can put the first one out of reach of the 20% buffer.
 * When it does, this gives the mile for a stop just inside reach, and whether the charge stop it stands in for
 * (the first one ahead) can go, because every stretch after it still ends at the buffer.
 * Returns null when the first stop is in reach, or when there is no stop ahead at all.
 */
export function reachStop(args: {
  startSoc: number;
  legs: SocLeg[];
  totalMiles: number;
  stops: { mile: number; kind: "charge" | "work"; floor?: number }[];
}): { mile: number; dropIndex: number | null } | null {
  const { startSoc, legs, totalMiles } = args;
  const ordered = args.stops.map((stop, index) => ({ ...stop, index })).sort((a, b) => a.mile - b.mile);
  if (ordered.length === 0) return null;
  const socAt = (mile: number) => startSoc - kwhBetween(legs, 0, mile) / PACK_KWH;
  const first = ordered[0];
  if (socAt(first.mile) >= (first.floor ?? SOC_TARGET) - 1e-4) return null;
  let lo = 0;
  let hi = first.mile;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (socAt(mid) >= SOC_TARGET) lo = mid;
    else hi = mid;
  }
  // A few miles inside reach, so the stop isn't on the buffer line itself.
  const mile = Math.max(1, lo - 5);
  let dropIndex: number | null = null;
  if (first.kind === "charge") {
    const rest = [{ mile, kind: "charge" as const }, ...ordered.slice(1)];
    const check = traceSoc({ startSoc, legs, totalMiles, stops: rest.map((stop) => ({ mile: stop.mile, kind: stop.kind, minutes: stop.kind === "work" ? 0 : 1 })) });
    const holds = check.stops.every((stop) => stop.arrive >= SOC_TARGET - 1e-4) && check.end >= SOC_TARGET - 1e-4;
    if (holds) dropIndex = first.index;
  }
  return { mile, dropIndex };
}
