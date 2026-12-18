import {
  dayById,
  formatClock,
  legRange,
  planTrip,
  type ChoiceDayId,
  type DayId,
  type Letter,
  type PlanInput,
  type RouteId,
  type TripPlan,
} from "../engine";
import { haversine, indexLine, polylineMiles, samplePolyline } from "./geo";
import { placeIndex, legRecord, nodeById, nodePoint, optionChain } from "./graph";
import { formatOffsetISO, tripInstant } from "./time";
import type { LatLon } from "./types";

const CHOICE_DAYS: ChoiceDayId[] = ["WED", "THU", "MON", "TUE"];
const HOTEL_DAYS: DayId[] = ["WED", "THU", "MON", "TUE"];
/** Straight hotel-to-hotel lines need a wider net than a TomTom polyline. */
const COARSE_MILES = 15;
const DENSE_MILES = 1;
const DENSE_POINTS = 12;
/** Past 10:00 PM Eastern. Exactly 10:00 is still on time. */
const LATE_MINUTE = 22 * 60;

export interface DecisionDeadline {
  dayId: ChoiceDayId;
  date: string;
  letter: Letter;
  name: string;
  lat: number;
  lon: number;
  /** Absolute trip minutes, same clock as the engine. */
  atAbs: number;
  at: string;
  clock: string;
  reason: string;
  /** depart: the options split at the start; pass: one option's hotel is on the other's road; split: they part mid-route. */
  kind?: DeadlineKind;
}

export type DeadlineKind = "depart" | "pass" | "split";

export interface LateArrival {
  dayId: DayId;
  place: string;
  clock: string;
  at: string;
  message: string;
}

export interface DecisionReport {
  deadlines: DecisionDeadline[];
  lateArrivals: LateArrival[];
}

function chainLine(chain: string[], polylines?: Record<string, LatLon[]>): LatLon[] {
  const points: LatLon[] = [];
  for (let i = 0; i < chain.length - 1; i += 1) {
    const id = `${chain[i]}>${chain[i + 1]}`;
    const provided = polylines?.[id];
    const seg = provided && provided.length >= 2 ? provided : [nodePoint(chain[i]), nodePoint(chain[i + 1])];
    for (const point of seg) {
      const prev = points[points.length - 1];
      if (!prev || haversine(prev, point) > 0.01) points.push(point);
    }
  }
  return points;
}

/** Thin a dense road line to about one point every quarter mile; the corners that matter at a one-mile threshold survive. */
export function thinLine(line: LatLon[], everyMiles = 0.25): LatLon[] {
  if (line.length <= 400) return line;
  return samplePolyline(line, everyMiles).map((point) => ({ lat: point.lat, lon: point.lon }));
}

export function lastNear(path: LatLon[], other: LatLon[], threshold: number): { point: LatLon; miles: number } {
  const samples = samplePolyline(path, 1);
  const against = indexLine(thinLine(other));
  let best = { point: path[0], miles: 0 };
  for (const sample of samples) {
    const distance = against.within(sample, threshold);
    if (distance <= threshold) {
      best = { point: { lat: sample.lat, lon: sample.lon }, miles: sample.miles };
    } else if (sample.miles > best.miles + 0.25) {
      // The routes have split; nothing later can move the last shared point, so stop here.
      // Full road geometry runs to thousands of points, and scanning the rest froze the page.
      break;
    }
  }
  return best;
}

function nearestName(point: LatLon, chain: string[]): string {
  let best = { name: "along the route", miles: 8 };
  for (const id of chain) {
    const miles = haversine(point, nodePoint(id));
    if (miles < best.miles) best = { name: nodeById(id).name, miles };
  }
  if (best.name !== "along the route") return best.name;
  // No overnight or stop nearby: name the closest known place on the map instead.
  let near = { name: "", miles: 40 };
  for (const place of placeIndex()) {
    const miles = haversine(point, place.point);
    if (miles < near.miles) near = { name: place.name, miles };
  }
  return near.name ? `near ${near.name.replace(/^Supercharger\s+/, "")}` : "the split on the route";
}

function driveMinutes(chain: string[], legMinutes?: Record<string, number>, route?: RouteId, fixes = false): number {
  let total = 0;
  for (let i = 0; i < chain.length - 1; i += 1) {
    const id = `${chain[i]}>${chain[i + 1]}`;
    const override = legMinutes?.[id];
    if (override != null && override > 0) {
      total += override;
      continue;
    }
    const record = legRecord(id, route, fixes);
    total += record ? legRange(record).likely : 0;
  }
  return total;
}

export function decisionDeadlines(
  input: PlanInput,
  plan: TripPlan = planTrip(input),
  options?: { polylines?: Record<string, LatLon[]>; legMinutes?: Record<string, number> },
): DecisionReport {
  const deadlines: DecisionDeadline[] = [];
  for (const dayId of CHOICE_DAYS) {
    const chainB = optionChain(dayId, "B", input);
    const chainC = optionChain(dayId, "C", input);
    const lineB = chainLine(chainB, options?.polylines);
    const lineC = chainLine(chainC, options?.polylines);
    if (lineB.length < 2 || lineC.length < 2) continue;
    const threshold = lineB.length >= DENSE_POINTS || lineC.length >= DENSE_POINTS ? DENSE_MILES : COARSE_MILES;
    const nearB = lastNear(lineB, lineC, threshold);
    const nearC = lastNear(lineC, lineB, threshold);
    const bIsEnd = haversine(nearB.point, nodePoint(chainB[chainB.length - 1])) <= 5;
    const cIsEnd = haversine(nearC.point, nodePoint(chainC[chainC.length - 1])) <= 5;
    const picked =
      cIsEnd && !bIsEnd
        ? { ...nearC, letter: "C" as const, chain: chainC }
        : bIsEnd && !cIsEnd
          ? { ...nearB, letter: "B" as const, chain: chainB }
          : nearB.miles >= nearC.miles
            ? { ...nearB, letter: "B" as const, chain: chainB }
            : { ...nearC, letter: "C" as const, chain: chainC };
    const start = nodePoint(picked.chain[0]);
    const end = nodePoint(picked.chain[picked.chain.length - 1]);
    const day = dayById(plan, dayId);
    let atAbs = day.departAbs;
    let kind: DeadlineKind = "depart";
    let reason = `${picked.letter} and the other option split at ${nearestName(picked.point, picked.chain)}. Choose before leaving.`;
    if (haversine(picked.point, start) <= 3) {
      atAbs = day.departAbs;
    } else if (haversine(picked.point, end) <= 5) {
      const alt = planTrip({
        ...input,
        legMinutes: options?.legMinutes ?? input.legMinutes,
        selections: { ...input.selections, [dayId]: picked.letter },
      });
      atAbs = dayById(alt, dayId).arriveAbs.likely;
      kind = "pass";
      const name = nodeById(picked.chain[picked.chain.length - 1]).name;
      reason = `${name} is the last place ${picked.letter === "B" ? "C" : "B"} is still ahead of you. After that the routes have split.`;
    } else {
      const line = picked.letter === "B" ? lineB : lineC;
      const total = polylineMiles(line) || 1;
      const fraction = Math.min(1, picked.miles / total);
      atAbs = day.departAbs + fraction * driveMinutes(picked.chain, options?.legMinutes, input.route, input.model === "ROVER");
      kind = "split";
      reason = `B and C share the road until ${nearestName(picked.point, [...chainB, ...chainC])}.`;
    }
    const name = nearestName(picked.point, [...chainB, ...chainC]);
    deadlines.push({
      dayId,
      date: day.date,
      letter: picked.letter,
      name,
      lat: picked.point.lat,
      lon: picked.point.lon,
      atAbs,
      at: formatOffsetISO(tripInstant(atAbs)),
      clock: formatClock(atAbs),
      reason,
      kind,
    });
  }

  const lateArrivals: LateArrival[] = [];
  for (const dayId of HOTEL_DAYS) {
    const day = dayById(plan, dayId);
    const clock = ((day.arriveAbs.likely % 1440) + 1440) % 1440;
    if (clock <= LATE_MINUTE) continue;
    const label = formatClock(day.arriveAbs.likely);
    lateArrivals.push({
      dayId,
      place: day.toName,
      clock: label,
      at: formatOffsetISO(tripInstant(day.arriveAbs.likely)),
      message: `${day.toName} ETA is ${label}, after 10:00 PM. Call the hotel if the desk closes.`,
    });
  }

  return { deadlines, lateArrivals };
}
