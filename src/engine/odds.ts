import { DAY_META, DAY_ORDER, FRI_HARD_MIN, FRI_SOFT_MIN, LIMIT_HOURS, MIN_REST_MIN, parseClock, type ChoiceDayId, type DayId, type Letter, type PlanInput, type TimeRange } from "./model";
import { dayById, planTrip, withChoice } from "./plan";

/**
 * How often a plan holds when drive times wander inside their best / worst windows.
 *
 * Each day's drive time is drawn from a PERT distribution on [best, worst] with the
 * mode at likely. PERT is the standard three-point estimate: it keeps most draws near
 * likely and gives the long traffic tail real but small weight. Charging, food and the
 * dog field keep their planned minutes. Thursday still waits 8 hours after Wednesday's
 * arrival; Friday still leaves at its locked time.
 *
 * This is a model of the ranges the app already shows, not a traffic forecast.
 */
export interface DayOdds {
  dayId: DayId;
  /** Share of runs with driving at or under 8.5 hours. */
  underLimit: number;
  /** Friday only: share of runs reaching Bethany by 5:00 PM. */
  bySoftLock?: number;
  /** Friday only: share of runs reaching Bethany by 7:00 PM. */
  byHardLock?: number;
  /** Thursday with a work window: share of runs reaching Florence by the window's start. */
  byLive?: number;
}

export interface TripOdds {
  runs: number;
  days: Record<DayId, DayOdds>;
  /** Share of runs where every northbound day holds (limit and the 7 PM Friday lock). */
  northbound: number;
}

/** Small seeded generator so the same plan always shows the same odds. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gamma(shape: number, rand: () => number): number {
  // Marsaglia and Tsang. Shape is at least 1 here.
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      // Box-Muller normal draw.
      const u1 = Math.max(rand(), 1e-12);
      const u2 = rand();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function pertDraw(range: TimeRange, rand: () => number): number {
  const { best, likely, worst } = range;
  const span = worst - best;
  if (!(span > 1e-9)) return likely;
  // Clamp to at least 1: a likely value outside best..worst would otherwise give a shape the gamma draw can't sample, and it would loop forever.
  const alpha = Math.max(1, 1 + (4 * (likely - best)) / span);
  const beta = Math.max(1, 1 + (4 * (worst - likely)) / span);
  const x = gamma(alpha, rand);
  const y = gamma(beta, rand);
  return best + (x / (x + y)) * span;
}

function clockOf(abs: number): number {
  return ((abs % 1440) + 1440) % 1440;
}

export function tripOdds(input: PlanInput, runs = 600, seed = 1216): TripOdds {
  const plan = planTrip(input);
  const rand = mulberry32(seed);
  const counts: Record<DayId, { under: number; soft: number; hard: number; live: number }> = {
    WED: { under: 0, soft: 0, hard: 0, live: 0 },
    THU: { under: 0, soft: 0, hard: 0, live: 0 },
    FRI: { under: 0, soft: 0, hard: 0, live: 0 },
    MON: { under: 0, soft: 0, hard: 0, live: 0 },
    TUE: { under: 0, soft: 0, hard: 0, live: 0 },
    WEDR: { under: 0, soft: 0, hard: 0, live: 0 },
  };
  const thuWork = dayById(plan, "THU").workArrive;
  let northboundHolds = 0;
  const thuRequested = DAY_META.THU.index * 1440 + parseClock(input.departures.THU);

  for (let run = 0; run < runs; run += 1) {
    let wedArrive = 0;
    let northOk = true;
    for (const id of DAY_ORDER) {
      const day = dayById(plan, id);
      const drive = pertDraw(day.driveMinutes, rand);
      const other = day.elapsedMinutes - day.driveMinutes.likely;
      let depart = day.departAbs;
      if (id === "THU") depart = Math.max(thuRequested, wedArrive + MIN_REST_MIN);
      const arrive = depart + drive + other;
      if (id === "WED") wedArrive = arrive;
      if (id === "THU" && thuWork && thuWork.windowStart != null) {
        const ratio = day.driveMinutes.likely > 0 ? drive / day.driveMinutes.likely : 1;
        const atFlorence = depart + thuWork.driveMinutes * ratio + thuWork.chargeMinutes;
        if (atFlorence <= thuWork.windowStart) counts.THU.live += 1;
      }
      const under = drive / 60 <= LIMIT_HOURS;
      if (under) counts[id].under += 1;
      if (id === "FRI") {
        if (clockOf(arrive) <= FRI_SOFT_MIN) counts.FRI.soft += 1;
        if (clockOf(arrive) <= FRI_HARD_MIN) counts.FRI.hard += 1;
        else northOk = false;
      }
      if ((id === "WED" || id === "THU" || id === "FRI") && !under) northOk = false;
    }
    if (northOk) northboundHolds += 1;
  }

  const days = {} as Record<DayId, DayOdds>;
  for (const id of DAY_ORDER) {
    days[id] = { dayId: id, underLimit: counts[id].under / runs };
    if (id === "FRI") {
      days[id].bySoftLock = counts.FRI.soft / runs;
      days[id].byHardLock = counts.FRI.hard / runs;
    }
    if (id === "THU" && thuWork && thuWork.windowStart != null) days[id].byLive = counts.THU.live / runs;
  }
  return { runs, days, northbound: northboundHolds / runs };
}

/** Odds that each of A, B and C holds for one choice day, with every other pick unchanged. */
export function optionOdds(input: PlanInput, day: ChoiceDayId, runs = 400): Record<Letter, TripOdds> {
  const out = {} as Record<Letter, TripOdds>;
  for (const letter of ["A", "B", "C"] as const) {
    out[letter] = tripOdds(withChoice(input, day, letter), runs);
  }
  return out;
}
