import breaksJson from "../data/breaks.json";
import type { DayId } from "../engine";
import type { LatLon } from "../conditions/types";
import { haversine } from "../conditions/geo";
import { openDuring, type Place } from "./places";

/** A rest area, welcome center or travel plaza on I-95. */
export interface BreakSpot extends Place {
  lat: number;
  lon: number;
  side: "NB" | "SB" | "both";
}

/** A short out-of-the-seat stop suggested inside a long stretch. Optional: it adds no time to the plan. */
export interface BreakSuggestion {
  spot: BreakSpot;
  /** Miles from the day's start. */
  mile: number;
  /** Planned clock when the truck passes it, engine absolute minutes. */
  atAbs: number;
  /** Driving minutes before and after the break. */
  before: number;
  after: number;
}

export const BREAK_MIN = 15;
/** How far a spot may sit from the traced outline and still count as on the route. */
const ON_ROUTE_MILES = 8;
/** Keep a break clear of the stops it splits. */
const MARGIN_MILES = 20;

const SPOTS = (breaksJson as { spots: BreakSpot[] }).spots;

const NORTHBOUND: Record<DayId, boolean> = { WED: true, THU: true, FRI: true, MON: false, TUE: false, WEDR: false };

function locate(point: LatLon, line: LatLon[], lineMiles: number[]): { mile: number; off: number } {
  let best = { mile: 0, off: Infinity };
  const latScale = 69.093;
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1];
    const b = line[i];
    const lonScale = latScale * Math.cos((point.lat * Math.PI) / 180);
    const bx = (b.lon - a.lon) * lonScale;
    const by = (b.lat - a.lat) * latScale;
    const px = (point.lon - a.lon) * lonScale;
    const py = (point.lat - a.lat) * latScale;
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
    const off = haversine(point, { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
    if (off < best.off) best = { mile: lineMiles[i - 1] + t * (lineMiles[i] - lineMiles[i - 1]), off };
  }
  return best;
}

/**
 * The break that best evens out a long stretch between two stops: on the day's side of the road,
 * open when the truck gets there, and clear of both ends. Null when nothing on the list fits.
 */
export function suggestBreak(
  dayId: DayId,
  line: LatLon[],
  lineMiles: number[],
  from: { mile: number; departAbs: number },
  to: { mile: number; arriveAbs: number },
): BreakSuggestion | null {
  const span = to.mile - from.mile;
  const minutes = to.arriveAbs - from.departAbs;
  if (span <= 2 * MARGIN_MILES || minutes <= 0) return null;
  const side = NORTHBOUND[dayId] ? "NB" : "SB";
  let best: BreakSuggestion | null = null;
  let bestScore = Infinity;
  for (const spot of SPOTS) {
    if (spot.side !== "both" && spot.side !== side) continue;
    const at = locate(spot, line, lineMiles);
    if (at.off > ON_ROUTE_MILES) continue;
    if (at.mile < from.mile + MARGIN_MILES || at.mile > to.mile - MARGIN_MILES) continue;
    const before = ((at.mile - from.mile) / span) * minutes;
    const atAbs = from.departAbs + before;
    if (openDuring(spot, atAbs, atAbs + BREAK_MIN) === "closed") continue;
    const after = minutes - before;
    // The longer half is what Brody feels, so pick the spot that keeps it shortest.
    const score = Math.max(before, after);
    if (score < bestScore) {
      bestScore = score;
      best = { spot, mile: at.mile, atAbs, before, after };
    }
  }
  return best;
}
