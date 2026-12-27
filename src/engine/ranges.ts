import { SPEED_FACTOR, allLegs, type GraphLeg, type TimeRange } from "./model";

/**
 * Google Maps typical drive-time windows, in minutes.
 * Likely time stays the stress-test planning minutes (OSRM × 0.82).
 * Other legs scale by the average best/likely and worst/likely of the
 * anchor legs on the same kind of road.
 */
export const GOOGLE_RANGES: Record<string, { best: number; worst: number; label: string }> = {
  "WED_A>FLORENCE": { best: 4 * 60, worst: 4 * 60 + 50, label: "Jacksonville to Florence" },
  "FLORENCE>THU_B": { best: 3 * 60 + 10, worst: 3 * 60 + 50, label: "Florence to Emporia" },
  "FLORENCE>THU_C": { best: 3 * 60 + 40, worst: 4 * 60 + 30, label: "Florence to Colonial Heights" },
  "THU_B>DEST": { best: 7 * 60 + 30, worst: 11 * 60 + 20, label: "Emporia to Bethany" },
  "THU_C>DEST": { best: 6 * 60 + 50, worst: 10 * 60, label: "Colonial Heights to Bethany" },
  "DEST>THU_C": { best: 7 * 60, worst: 9 * 60 + 10, label: "Bethany to Colonial Heights" },
};

export function planningMinutes(leg: GraphLeg): number {
  return leg.base_minutes * SPEED_FACTOR;
}

interface Ratio {
  best: number;
  worst: number;
}

function averageRatio(ids: string[]): Ratio {
  const byId = new Map(allLegs().map((leg) => [leg.id, leg]));
  let best = 0;
  let worst = 0;
  for (const id of ids) {
    const leg = byId.get(id);
    if (!leg) throw new Error(`Missing anchor leg ${id}`);
    const likely = planningMinutes(leg);
    const google = GOOGLE_RANGES[id];
    best += google.best / likely;
    worst += google.worst / likely;
  }
  return { best: best / ids.length, worst: worst / ids.length };
}

const SOUTH = averageRatio(["WED_A>FLORENCE", "FLORENCE>THU_B", "FLORENCE>THU_C"]);
const NYC_NORTH = averageRatio(["THU_B>DEST", "THU_C>DEST"]);
const NYC_SOUTH = averageRatio(["DEST>THU_C"]);

function profileFor(legId: string): Ratio {
  if (legId.endsWith(">DEST")) return NYC_NORTH;
  if (legId.startsWith("DEST>")) return NYC_SOUTH;
  return SOUTH;
}

export function legRange(leg: GraphLeg): TimeRange {
  const likely = planningMinutes(leg);
  // Google windows were measured on I-95, so bypass legs scale from the road profile.
  const anchor = leg.variant ? undefined : GOOGLE_RANGES[leg.id];
  const scaled = anchor
    ? { best: anchor.best, worst: anchor.worst }
    : { best: likely * profileFor(leg.id).best, worst: likely * profileFor(leg.id).worst };
  return {
    best: Math.min(scaled.best, likely),
    likely,
    worst: Math.max(scaled.worst, likely),
  };
}

export function addRanges(a: TimeRange, b: TimeRange): TimeRange {
  return { best: a.best + b.best, likely: a.likely + b.likely, worst: a.worst + b.worst };
}

export function zeroRange(): TimeRange {
  return { best: 0, likely: 0, worst: 0 };
}
