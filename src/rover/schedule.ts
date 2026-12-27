import { BYPASS_VIA, SCENARIOS, allBypassLegs, allLegs, dayScenario, SOC_FLOOR, SOC_MAX, SOC_TARGET, SPEED_FACTOR, V2_PEAK_KW, hasBypass, legBetween, nodeName, type GraphLeg } from "../engine/model";
import { chargeMinutes, kwhBetween, reachStop, traceSoc } from "../engine/soc";
import { PACK_KWH, effScale, startSocFor } from "../engine/model";
import corridorJson from "../data/corridor-chargers.json";
import { FIELD_MIN, TAKEOUT_MIN } from "../engine/model";
import { dayById } from "../engine/plan";
import { MIN_PARK_MIN, PARKED_FILL_MAX, chargeAfter, corridorMiles, planAfterWork } from "../engine/afterwork";
import { formatClock } from "../engine/format";
import { parseClock } from "../engine/model";
import type { DayId, DayPlan, PlanInput, TripPlan } from "../engine";
import { chainsForPlan, chargerNodes, maybeNode, nodePoint } from "../conditions/graph";
import type { LatLon } from "../conditions/types";
import { foodAt, hasField, placesFor } from "./places";
import { BREAK_MIN, suggestBreak, type BreakSuggestion } from "./breaks";

/**
 * One day laid out stop by stop, with the family's needs at each stop.
 * Built only from the engine's own numbers: the same drive minutes, charge minutes,
 * Florence block, food and dog field the 8.5-hour test already counts.
 */

/** "extra" is a stop added on the road with the Add a stop button. */
export type StopKind = "depart" | "charge" | "work" | "arrive" | "extra";

export interface FamilyTask {
  who: "Brody" | "Nash" | "Minnie" | "Everyone";
  text: string;
  /** Things that need attention, such as a long stretch or a dark field. */
  alert?: boolean;
  /** The long-stretch note, which a suggested break rewrites. */
  stretch?: boolean;
  /** A few words for the stop's chip when the task is an alert. */
  short?: string;
  /** The late check-in alert, which the hotel's own Desk chip already covers. */
  lateDesk?: boolean;
}

export interface ScheduleStop {
  id: string;
  /** Graph node behind the stop (hotel, Florence, home, a charger) when known. */
  nodeId: string | null;
  kind: StopKind;
  name: string;
  /** Miles from the day's start. */
  mile: number;
  /** Engine absolute minutes when the truck arrives here (departure for the first stop). */
  arriveAbs: number;
  /** Minutes parked here: the charge, plus any time the food run or the throw runs past it. */
  minutes: number;
  /** Minutes the truck needs on the charger here (the Florence block at the work stop). */
  chargeMin: number;
  departAbs: number;
  point: LatLon | null;
  food: boolean;
  field: boolean;
  /** The day's long midday break (lunch and a walk) is here. */
  halftime?: boolean;
  /** Part of a morning planned at the hotel: the breakfast charge, or the stop on the way out. */
  morning?: "charge" | "errand";
  /** Nate's own charge level here: the stop fills at least this far. */
  minDepart?: number;
  /** Lowest arrival taken here (the truck's own plan), in place of the 20% buffer. */
  floor?: number;
  /** Nate's planned minutes here (Sunday's hour at Florence); the truck keeps charging while you stay. */
  stayMin?: number;
  /** Nate's notes for this stop: the charge level to watch for and the weather. */
  notes?: string[];
  /** Nate's planned meal stop: the food run goes here and nowhere else that day. */
  meal?: boolean;
  /** How that meal works, in place of the generic food-run line. */
  mealNote?: string;
  tasks: FamilyTask[];
  /** State of charge (0 to 1) when the truck pulls in, and when it leaves. Same value at home and the hotel. */
  arriveSoc: number;
  departSoc: number;
  /** One-word care for each of the family at this stop, for the badges. Empty at home. */
  care: CareBadge[];
  /** At a hotel: the trip to the nearby Supercharger that gets the truck to the morning charge level. */
  overnight?: OvernightCharge;
}

export interface OvernightCharge {
  chargerId: string;
  /** Charger name without the "Supercharger" prefix. */
  name: string;
  address: string | null;
  point: LatLon;
  /** Hotel to charger, one way. */
  miles: number;
  kw: number;
  fromSoc: number;
  toSoc: number;
  /** Minutes plugged in. */
  chargeMin: number;
  /** Minutes from leaving the hotel to parking back there: drive, charge, drive. */
  totalMin: number;
  /** Engine absolute minutes: leaves the hotel after check-in, and parks back there. */
  startAbs: number;
  doneAbs: number;
  /** The hotel has its own EV charger, so plugging in there overnight is a slower free option. */
  hotelEv: boolean;
}

export interface CareBadge {
  who: "Brody" | "Nash" | "Minnie";
  /** One word: Feed, Stretch, Throw, Walk, Water. */
  word: string;
  /** A short second line: Diaper, Leash, Litter pan. */
  sub: string;
  /** Hours since the last stop, when that stretch ran past Brody's target. */
  tag?: string;
  alert?: boolean;
}

export interface DaySoc {
  start: number;
  end: number;
  /** Lowest arrival in the day and where it happens. */
  lowest: number;
  lowestStopId: string;
  /** The plan's buffer (SOC_TARGET) and hard floor (SOC_FLOOR). */
  buffer: number;
  floor: number;
}

export interface DaySchedule {
  dayId: DayId;
  day: DayPlan;
  stops: ScheduleStop[];
  /** Route outline for the map and for tracking: nodes plus the bridge on bypass legs. */
  line: LatLon[];
  /** Mile marks of each point in `line`. */
  lineMiles: number[];
  totalMiles: number;
  /** Longest stretch between stops, minutes. */
  longestStretch: number;
  /** Optional Brody breaks inside long stretches, keyed by the index of the stop they come before. */
  breaks: { beforeStop: number; suggestion: BreakSuggestion }[];
  checklist: ChecklistItem[];
  soc: DaySoc;
}

export interface ChecklistItem {
  who: "Brody" | "Nash" | "Minnie" | "Truck" | "Supplies";
  text: string;
  /** Second line, such as the pinch test. */
  sub?: string;
  /** Longer note behind an info tap. */
  info?: string;
}

/** Stops more than three hours apart are flagged for Brody. Two to three hours is the target. */
export const BRODY_STRETCH_MIN = 180;
/** Past four hours between stops the note becomes an alert. */
export const BRODY_ALERT_MIN = 240;
const MEAL_CLOCKS = [7 * 60 + 30, 12 * 60 + 30, 18 * 60];

function clockOf(abs: number): number {
  return ((abs % 1440) + 1440) % 1440;
}

function legMinutes(leg: GraphLeg, input: PlanInput): number {
  const live = input.legMinutes?.[leg.id];
  return live != null && live > 0 ? live : leg.base_minutes * SPEED_FACTOR;
}

function stopDetail(leg: GraphLeg, input: PlanInput, dayId: DayId) {
  return (dayScenario(input, dayId) === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base) ?? [];
}

function nameOnly(name: string): string {
  return name.replace(/^Supercharger\s+/, "");
}


/** Check-in and unloading before one adult takes the truck to charge. */
export const CHECKIN_MIN = 15;

function milesBetween(a: LatLon, b: LatLon): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

/** A morning planned at a hotel: the truck charges over breakfast at a Supercharger nearby instead of the night before. */
export interface MorningPlan {
  charger: string;
  chargerMile: number;
  toChargerMin: number;
  toSoc: number;
  breakfast: string;
  errand?: { label: string; opens: string; minutes: number; driveMin: number; rejoinMin: number };
}

export function morningAt(hotelId: string | null): MorningPlan | undefined {
  if (!hotelId) return undefined;
  const node = maybeNode(hotelId) as { type?: string; morning?: MorningPlan } | undefined;
  return node?.type === "hotel" ? node.morning : undefined;
}

/** Days on the way home where every charge goes to 60% at the least and 80% when another stop follows. */
export const FULLER_DAYS: DayId[] = ["MON", "TUE", "WEDR"];
export const FULLER_MIN = 0.6;

/** The day before, for a morning that starts from the last night's arrival. */
const PREV_DAY: Partial<Record<DayId, DayId>> = { TUE: "MON", WEDR: "TUE" };

/** The Supercharger trip after a hotel arrival that brings the truck back up for the next morning. */
export function overnightCharge(
  hotelId: string | null,
  arriveAbs: number,
  fromSoc: number,
  input: PlanInput,
  dayId?: DayId,
): OvernightCharge | undefined {
  if (!hotelId) return undefined;
  const hotel = maybeNode(hotelId);
  if (!hotel || hotel.type !== "hotel") return undefined;
  if (morningAt(hotelId)) return undefined;
  const toSoc = input.morningSoc;
  if (toSoc <= fromSoc + 0.005) return undefined;
  const here = { lat: hotel.lat, lon: hotel.lon };
  let best: { node: ReturnType<typeof chargerNodes>[number]; miles: number } | undefined;
  for (const node of chargerNodes()) {
    const miles = milesBetween(here, { lat: node.lat, lon: node.lon });
    if (!best || miles < best.miles) best = { node, miles };
  }
  const hotelEv = /on-site EV/i.test((hotel as { notes?: string }).notes ?? "");
  // A hotel with its own chargers can still point at a Supercharger a little further out, for a faster top-up.
  if (!best || best.miles > (hotelEv ? 8 : 5)) return undefined;
  const scenario = SCENARIOS[dayId ? dayScenario(input, dayId) : input.scenario];
  const kw = (best.node as { kw?: number }).kw ?? V2_PEAK_KW;
  const rate = kw <= V2_PEAK_KW ? scenario.florenceKw : scenario.chargeKw;
  const chargeMin = chargeMinutes(fromSoc, toSoc, rate);
  // Road miles run about a third longer than straight-line; town driving at about 25 mph, three minutes at the least.
  const driveMin = Math.max(3, Math.round(((best.miles * 1.3) / 25) * 60));
  const totalMin = chargeMin + driveMin * 2;
  const startAbs = arriveAbs + CHECKIN_MIN;
  return {
    chargerId: best.node.id,
    name: nameOnly(best.node.name),
    address: (best.node as { address?: string }).address ?? null,
    point: { lat: best.node.lat, lon: best.node.lon },
    miles: Math.round(best.miles * 1.3 * 10) / 10,
    kw,
    fromSoc,
    toSoc,
    chargeMin,
    totalMin,
    startAbs,
    doneAbs: startAbs + totalMin,
    hotelEv,
  };
}

/**
 * A named Supercharger for a stop the engine adds where the route sketch names none. It comes from the
 * planned stops of the other legs that share this leg's start or end (same corridor), placed by its
 * distance from that shared end, and must sit within 40 miles of the gap's middle. Friday from Emporia
 * on the bypass gets Hamilton Township, NJ this way.
 */
function fillCharger(
  leg: GraphLeg,
  legIndex: number,
  legs: GraphLeg[],
  at: number,
  taken: Set<string>,
): { id: string; name: string; mile: number; point: LatLon } | null {
  const legStart = legs.slice(0, legIndex).reduce((sum, l) => sum + l.miles, 0);
  const siblings = (hasBypass(leg.id) ? allBypassLegs() : allLegs()).filter(
    (other) => other.id !== leg.id && (other.to === leg.to || other.from === leg.from),
  );
  const nodes = chargerNodes();
  let best: { id: string; name: string; mile: number; point: LatLon; off: number; kw: number } | null = null;
  for (const other of siblings) {
    const stops = [...(other.planned_stops_detail.base ?? []), ...(other.planned_stops_detail.cold ?? [])];
    for (const stop of stops) {
      const node = nodes.find((n) => n.id === `SC_${stop.supercharge_info_id}`);
      if (!node || taken.has(node.id)) continue;
      const within = other.to === leg.to ? leg.miles - (other.miles - stop.route_mile) : stop.route_mile;
      if (within < 5 || within > leg.miles - 5) continue;
      const mile = legStart + within;
      const off = Math.abs(mile - at);
      if (off > 40) continue;
      const kw = (node as { kw?: number }).kw ?? 0;
      // Within 15 miles of each other, the faster charger wins; otherwise the closer one does.
      const better = !best
        || (Math.abs(off - best.off) <= 15 ? kw > best.kw || (kw === best.kw && off < best.off) : off < best.off);
      if (better) {
        best = { id: node.id, name: nameOnly(node.name), mile, point: { lat: node.lat, lon: node.lon }, off, kw };
      }
    }
  }
  return best && { id: best.id, name: best.name, mile: best.mile, point: best.point };
}

const corridor = corridorJson as { chargers: { id: string; from: string; route_mile: number }[] };

/**
 * A named Supercharger right off the road for a stop Rover would otherwise leave to the truck: the last one
 * before `latest` (where the battery would reach the 10% floor), and not far behind where the stop was wanted,
 * which is how the truck's planner picks. Miles are from the start of the day, so only the day's first leg.
 */
function corridorCharger(
  legs: GraphLeg[],
  legIndex: number,
  at: number,
  latest: number,
  taken: Set<string>,
): { id: string; name: string; mile: number; point: LatLon } | null {
  const leg = legs[legIndex];
  if (!leg) return null;
  // Corridor miles run from the start of their own leg; the day's mile adds the legs before it.
  const legStart = legs.slice(0, legIndex).reduce((sum, l) => sum + l.miles, 0);
  const nodes = chargerNodes();
  let best: { id: string; name: string; mile: number; point: LatLon } | null = null;
  for (const c of corridor.chargers) {
    if (c.from !== leg.from || taken.has(c.id)) continue;
    const mile = legStart + c.route_mile;
    if (c.route_mile < 5 || c.route_mile > leg.miles - 5 || mile > latest || mile < at - 30) continue;
    const node = nodes.find((n) => n.id === c.id);
    if (!node) continue;
    if (!best || mile > best.mile) best = { id: node.id, name: nameOnly(node.name), mile, point: { lat: node.lat, lon: node.lon } };
  }
  return best;
}

interface Raw {
  legIndex?: number;
  nodeId: string | null;
  kind: StopKind;
  name: string;
  mile: number;
  minutes: number;
  point: LatLon | null;
  /** Nate's own charge level for the stop, from the leg's sketch. */
  minDepart?: number;
  /** Lowest arrival taken at this stop (the truck's own plan), in place of the 20% buffer. */
  floor?: number;
  stayMin?: number;
  notes?: string[];
  meal?: boolean;
  mealNote?: string;
}

export function daySchedule(plan: TripPlan, input: PlanInput, dayId: DayId): DaySchedule {
  const day = dayById(plan, dayId);
  const chain = chainsForPlan(input)[dayId];
  const route = input.route ?? "I95";
  const legs = chain.slice(0, -1).map((from, i) => legBetween(from, chain[i + 1], route, input.model === "ROVER"));

  // Route outline with mile marks scaled to the routed miles of each leg.
  const line: LatLon[] = [nodePoint(chain[0])];
  const lineMiles: number[] = [0];
  let mileBase = 0;
  legs.forEach((leg, i) => {
    const to = nodePoint(chain[i + 1]);
    if (route === "BYPASS" && hasBypass(leg.id)) {
      // The bridge sits about 100 road miles from Bethany on every bypass leg.
      const bridgeFromStart = leg.to === "DEST" ? leg.miles - 100 : 100;
      line.push({ lat: BYPASS_VIA.lat, lon: BYPASS_VIA.lon });
      lineMiles.push(mileBase + bridgeFromStart);
    }
    mileBase += leg.miles;
    line.push(to);
    lineMiles.push(mileBase);
  });

  // Charge stops from the route sketch, carrying the engine's charge minutes.
  const raws: Raw[] = [{ nodeId: chain[0], kind: "depart", name: day.fromName, mile: 0, minutes: 0, point: nodePoint(chain[0]) }];
  const enroute: Raw[] = [];
  let legStart = 0;
  legs.forEach((leg, i) => {
    const details = stopDetail(leg, input, dayId);
    for (const stop of details) {
      const node = chargerNodes().find(
        (n) => n.id === `SC_${stop.supercharge_info_id}` || nameOnly(n.name) === nameOnly(stop.name),
      );
      enroute.push({
        legIndex: i,
        nodeId: node?.id ?? null,
        kind: "charge",
        name: nameOnly(stop.name),
        mile: legStart + stop.route_mile,
        minutes: 0,
        point: node ? { lat: node.lat, lon: node.lon } : null,
        minDepart: stop.charge_to_min,
        floor: stop.arrive_floor,
        stayMin: stop.stay_min,
        notes: stop.notes,
        meal: stop.meal,
        mealNote: stop.meal_note,
      });
    }
    legStart += leg.miles;
    if (dayId === "THU" && i === 0) {
      raws.push({
        nodeId: "FLORENCE",
        kind: "work",
        name: nodeName("FLORENCE").replace(/\s*\(live work stop\)/, ""),
        mile: legStart,
        minutes: day.florenceBlockMinutes,
        point: nodePoint("FLORENCE"),
      });
    }
  });
  // The stop count is the engine's formula. When the route sketch names fewer stops (the bypass drops the
  // Bronx stop), split the longest gap for each missing one and let Tesla's planner name the site.
  // A fixed work window plans the stops after the work stop on its own (further down), so only the ones before it count here.
  const workRawF = raws.find((raw) => raw.kind === "work");
  if (workRawF && day.afterWorkStops != null) {
    for (let k = enroute.length - 1; k >= 0; k -= 1) if (enroute[k].mile > workRawF.mile) enroute.splice(k, 1);
  }
  const formulaStops = day.chargeStopCount - (dayId === "THU" ? 1 : 0) - (workRawF ? (day.afterWorkStops ?? 0) : 0);
  while (enroute.length < formulaStops) {
    const marks = [0, ...enroute.map((stop) => stop.mile).sort((a, b) => a - b), day.miles];
    let at = 0;
    let widest = -1;
    for (let i = 1; i < marks.length; i += 1) {
      if (marks[i] - marks[i - 1] > widest) {
        widest = marks[i] - marks[i - 1];
        at = (marks[i] + marks[i - 1]) / 2;
      }
    }
    const corridor = route === "BYPASS" && legs.some((leg) => hasBypass(leg.id)) ? " on the I-287 side" : "";
    let acc2 = 0;
    let legIndex = legs.length - 1;
    for (let i = 0; i < legs.length; i += 1) {
      acc2 += legs[i].miles;
      if (at <= acc2) {
        legIndex = i;
        break;
      }
    }
    const taken = new Set(enroute.map((stop) => stop.nodeId).filter(Boolean) as string[]);
    // A curated I-95 charger first; a sibling leg's sketched stop only when it's close to where the stop is wanted.
    const sibling = fillCharger(legs[legIndex], legIndex, legs, at, taken);
    const named = corridorCharger(legs, legIndex, at, at + 15, taken) ?? (sibling && Math.abs(sibling.mile - at) <= 25 ? sibling : null);
    enroute.push(
      named
        ? { legIndex, nodeId: named.id, kind: "charge", name: named.name, mile: named.mile, minutes: 0, point: named.point }
        : { legIndex, nodeId: null, kind: "charge", name: `Supercharger${corridor}, picked by the truck`, mile: at, minutes: 0, point: null },
    );
  }
  // The sketch places stops for a full battery. Leaving under 100% can put the first one out of reach, so a stop
  // goes in where the battery still holds the 20% buffer, as the engine does: a named charger there, or the truck's pick.
  {
    const startSoc0 = startSocFor(input, dayId);
    const reachLegs: { endMile: number; eff: number }[] = [];
    let endR = 0;
    for (const leg of legs) {
      endR += leg.miles;
      const live = input.legEfficiency?.[leg.id];
      reachLegs.push({ endMile: endR, eff: (live != null && Number.isFinite(live) && live > 0 ? live : SCENARIOS[dayScenario(input, dayId)].eff) * effScale(input) });
    }
    const work = raws.find((raw) => raw.kind === "work");
    const ahead = [...enroute, ...(work ? [work] : [])];
    const reach = reachStop({ startSoc: startSoc0, legs: reachLegs, totalMiles: day.miles, stops: ahead.map((stop) => ({ mile: stop.mile, kind: stop.kind as "charge" | "work", floor: stop.floor })) });
    // Only where the engine has charging to give before that point; a stop with nothing to add would just sit there.
    const firstMile = Math.min(...ahead.map((stop) => stop.mile));
    const budget = work && firstMile < work.mile && day.workArrive ? day.workArrive.chargeMinutes : day.enrouteChargeMinutes;
    if (reach && budget > 0) {
      // ROVER: follow the engine's own call on dropping, so the two keep the same stops.
      const drop = day.family ? day.family.stopMinutes.length === ahead.length : reach.dropIndex != null;
      const firstAhead = [...ahead].sort((a, b) => a.mile - b.mile)[0];
      const dropped = drop ? (reach.dropIndex != null ? ahead[reach.dropIndex] : firstAhead.kind === "charge" ? firstAhead : null) : null;
      if (dropped) enroute.splice(enroute.indexOf(dropped), 1);
      const at = reach.mile;
      let acc3 = 0;
      let legIndex = legs.length - 1;
      for (let i = 0; i < legs.length; i += 1) {
        acc3 += legs[i].miles;
        if (at <= acc3) {
          legIndex = i;
          break;
        }
      }
      const taken = new Set(enroute.map((stop) => stop.nodeId).filter(Boolean) as string[]);
      const filled = fillCharger(legs[legIndex], legIndex, legs, at, taken);
      // The last mile the battery still holds 12% (the 10% floor plus a little), for a named charger past the buffer point.
      let floorMile = at;
      {
        let lo = 0;
        let hi = day.miles;
        for (let i = 0; i < 40; i += 1) {
          const mid = (lo + hi) / 2;
          if (startSoc0 - kwhBetween(reachLegs, 0, mid) / PACK_KWH >= SOC_FLOOR + 0.02) lo = mid;
          else hi = mid;
        }
        floorMile = lo;
      }
      const named = corridorCharger(legs, legIndex, at, floorMile, taken) ?? (filled && filled.mile <= at + 5 && filled.mile >= at - 10 ? filled : null);
      enroute.push(
        named
          ? { legIndex, nodeId: named.id, kind: "charge", name: named.name, mile: named.mile, minutes: 0, point: named.point }
          : { legIndex, nodeId: null, kind: "charge", name: "Supercharger, picked by the truck", mile: at, minutes: 0, point: null },
      );
    }
  }
  // Charging past 90% crawls. When a stop would have to fill that high to reach the next one (a low start, or a long
  // gap to the next sketched stop), add a stop where 80% from the first runs down to 20%, so both charge in the fast
  // range, the way the truck plans it.
  let splitLong = false;
  for (let pass = 0; pass < 2; pass += 1) {
    const legsE: { endMile: number; eff: number }[] = [];
    let endE = 0;
    for (const leg of legs) {
      endE += leg.miles;
      const live = input.legEfficiency?.[leg.id];
      legsE.push({ endMile: endE, eff: (live != null && Number.isFinite(live) && live > 0 ? live : SCENARIOS[dayScenario(input, dayId)].eff) * effScale(input) });
    }
    const workRaw = raws.find((raw) => raw.kind === "work");
    const ordered = [...enroute, ...(workRaw ? [workRaw] : [])].sort((a, b) => a.mile - b.mile);
    const t = traceSoc({
      startSoc: startSocFor(input, dayId),
      legs: legsE,
      totalMiles: day.miles,
      stops: ordered.map((stop) => ({ mile: stop.mile, kind: stop.kind as "charge" | "work", minutes: stop.kind === "work" ? 0 : 1 })),
    });
    // Only a low start: the first charge of a day that leaves under 80%. Full mornings keep the engine's stops.
    if (startSocFor(input, dayId) >= SOC_MAX) break;
    const first = ordered.findIndex((stop) => stop.kind === "charge");
    const i = first >= 0 && t.stops[first].depart > 0.9 + 1e-6 ? first : -1;
    if (i < 0) break;
    const from = ordered[i];
    const nextMile = ordered[i + 1]?.mile ?? day.miles;
    let lo = from.mile;
    let hi = day.miles;
    for (let k = 0; k < 40; k += 1) {
      const mid = (lo + hi) / 2;
      if (SOC_MAX - kwhBetween(legsE, from.mile, mid) / PACK_KWH >= SOC_TARGET) lo = mid;
      else hi = mid;
    }
    const at = Math.min(lo - 5, nextMile - 15);
    if (at <= from.mile + 20) break;
    let accL = 0;
    let legIndex = legs.length - 1;
    for (let k = 0; k < legs.length; k += 1) {
      accL += legs[k].miles;
      if (at <= accL) {
        legIndex = k;
        break;
      }
    }
    const taken = new Set(enroute.map((stop) => stop.nodeId).filter(Boolean) as string[]);
    const filled = fillCharger(legs[legIndex], legIndex, legs, at, taken);
    const named = filled && filled.mile <= at + 5 && filled.mile >= at - 15 ? filled : corridorCharger(legs, legIndex, at, at + 5, taken);
    enroute.push(
      named
        ? { legIndex, nodeId: named.id, kind: "charge", name: named.name, mile: named.mile, minutes: 0, point: named.point }
        : { legIndex, nodeId: null, kind: "charge", name: "Supercharger, picked by the truck", mile: at, minutes: 0, point: null },
    );
    splitLong = true;
  }
  // After a split, a sketched stop just past the new one can be dead weight: drop any charge stop the day reaches
  // its 20% marks without, as long as no other stop then has to fill past 85%.
  if (splitLong) {
    const legsE: { endMile: number; eff: number }[] = [];
    let endE = 0;
    for (const leg of legs) {
      endE += leg.miles;
      const live = input.legEfficiency?.[leg.id];
      legsE.push({ endMile: endE, eff: (live != null && Number.isFinite(live) && live > 0 ? live : SCENARIOS[dayScenario(input, dayId)].eff) * effScale(input) });
    }
    const workRaw = raws.find((raw) => raw.kind === "work");
    const fits = (list: Raw[]) => {
      const ordered = [...list, ...(workRaw ? [workRaw] : [])].sort((a, b) => a.mile - b.mile);
      const t = traceSoc({
        startSoc: startSocFor(input, dayId),
        justEnough: true,
        legs: legsE,
        totalMiles: day.miles,
        stops: ordered.map((stop) => ({ mile: stop.mile, kind: stop.kind as "charge" | "work", minutes: 1 })),
      });
      return t.lowest >= SOC_TARGET - 0.005 && t.stops.every((stop, k) => ordered[k].kind === "work" || stop.depart <= 0.85 + 1e-6);
    };
    for (let k = enroute.length - 1; k >= 0; k -= 1) {
      const without = enroute.filter((_, j) => j !== k);
      if (enroute.length > 1 && fits(without)) enroute.splice(k, 1);
    }
  }
  // A hotel whose morning charger is down the road (Elkton to Aberdeen): the night's last charge leaves enough to get
  // there the next morning with the 20% buffer, as the engine plans it.
  {
    const endMorning = morningAt(chain[chain.length - 1]);
    const lastStop = [...enroute].filter((stop) => stop.kind === "charge").sort((a, b) => b.mile - a.mile)[0];
    if (endMorning && endMorning.chargerMile > 1 && lastStop) {
      const eff = SCENARIOS[dayScenario(input, dayId)].eff * effScale(input);
      const need = SOC_TARGET + (day.miles - lastStop.mile + endMorning.chargerMile) / eff / PACK_KWH;
      lastStop.minDepart = Math.max(lastStop.minDepart ?? 0, Math.min(0.9, need));
    }
  }
  let splitByNeed = false;
  // Charge minutes follow the engine's totals (before and after the work stop on Thursday), split stop by
  // stop by what each stop has to add so the stretch after it arrives at 20% or better.
  {
    const startSoc0 = startSocFor(input, dayId);
    const socLegs0: { endMile: number; eff: number }[] = [];
    let end0 = 0;
    for (const leg of legs) {
      end0 += leg.miles;
      const live = input.legEfficiency?.[leg.id];
      socLegs0.push({ endMile: end0, eff: (live != null && Number.isFinite(live) && live > 0 ? live : SCENARIOS[dayScenario(input, dayId)].eff) * effScale(input) });
    }
    const work = raws.find((raw) => raw.kind === "work");
    const ordered = [...enroute, ...(work ? [work] : [])].sort((a, b) => a.mile - b.mile);
    splitByNeed = splitLong || (!work && enroute.some((stop) => corridor.chargers.some((c) => c.id === stop.nodeId)));
    // Dec 26 2026, Nate: on the way home every charge goes to 60% at the least, and to 80% when another stop follows,
    // for range in the cold, not just enough to reach the next charger.
    if (FULLER_DAYS.includes(dayId)) {
      splitByNeed = false;
      for (const stop of enroute) if (stop.kind === "charge") stop.minDepart = Math.max(stop.minDepart ?? 0, FULLER_MIN);
    }
    const trace0 = traceSoc({
      startSoc: startSoc0,
      justEnough: splitByNeed,
      legs: socLegs0,
      totalMiles: day.miles,
      stops: ordered.map((stop) => ({ mile: stop.mile, kind: stop.kind as "charge" | "work", minutes: stop.kind === "work" ? 0 : 1, minDepart: stop.minDepart })),
    });
    const weight = new Map<Raw, number>();
    ordered.forEach((stop, i) => {
      if (stop.kind !== "work") weight.set(stop, chargeMinutes(trace0.stops[i].arrive, trace0.stops[i].depart, SCENARIOS[dayScenario(input, dayId)].chargeKw));
    });
    const share = (group: Raw[], total: number) => {
      const sum = group.reduce((acc, stop) => acc + (weight.get(stop) ?? 0), 0);
      for (const stop of group) stop.minutes = sum > 0 ? (total * (weight.get(stop) ?? 0)) / sum : group.length > 0 ? total / group.length : 0;
    };
    if (splitByNeed) {
      // A stop moved to a named charger off the engine's mile: each stop adds only what the next stretch needs,
      // the way the truck's planner splits it, so neither stop is a long one.
      for (const stop of enroute) stop.minutes = weight.get(stop) ?? stop.minutes;
    } else if (day.workArrive && work) {
      const before = enroute.filter((stop) => stop.mile < work.mile);
      const after = enroute.filter((stop) => stop.mile >= work.mile);
      share(before, day.workArrive.chargeMinutes);
      share(after, day.enrouteChargeMinutes - (before.length > 0 ? day.workArrive.chargeMinutes : 0));
    } else {
      share(enroute, day.enrouteChargeMinutes);
    }
  }
  // ROVER: take each stop's charge minutes straight from the engine, so the family plan lines up stop by stop.
  if (day.family && !splitByNeed) {
    const work = raws.find((raw) => raw.kind === "work");
    const middleRaws = [...enroute, ...(work ? [work] : [])].sort((a, b) => a.mile - b.mile);
    if (middleRaws.length === day.family.stopMinutes.length) {
      middleRaws.forEach((raw, i) => {
        if (raw.kind === "charge") raw.minutes = day.family!.stopMinutes[i];
      });
    }
  }
  raws.push(...enroute);
  raws.push({ nodeId: chain[chain.length - 1], kind: "arrive", name: day.toName, mile: day.miles, minutes: 0, point: nodePoint(chain[chain.length - 1]) });
  raws.sort((a, b) => a.mile - b.mile);

  // Drive minutes per mile, leg by leg, so the clock follows the engine.
  const legEnds: { endMile: number; perMile: number }[] = [];
  let acc = 0;
  const legSum = legs.reduce((sum, leg) => sum + legMinutes(leg, input), 0);
  const scale = legSum > 0 ? day.driveMinutes.likely / legSum : 1;
  for (const leg of legs) {
    acc += leg.miles;
    legEnds.push({ endMile: acc, perMile: (legMinutes(leg, input) * scale) / leg.miles });
  }
  const driveBetween = (fromMile: number, toMile: number): number => {
    let minutes = 0;
    let start = 0;
    for (const leg of legEnds) {
      const lo = Math.max(fromMile, start);
      const hi = Math.min(toMile, leg.endMile);
      if (hi > lo) minutes += (hi - lo) * leg.perMile;
      start = leg.endMile;
    }
    return minutes;
  };

  // Lay out the clock.
  const stops: ScheduleStop[] = [];
  let clock = day.departAbs;
  let prevMile = 0;
  raws.forEach((raw, i) => {
    if (i > 0) clock += driveBetween(prevMile, raw.mile);
    prevMile = raw.mile;
    stops.push({
      id: `${dayId}-${i}`,
      nodeId: raw.nodeId,
      kind: raw.kind,
      name: raw.name,
      mile: raw.mile,
      arriveAbs: clock,
      minutes: raw.minutes,
      chargeMin: raw.minutes,
      departAbs: clock + raw.minutes,
      point: raw.point,
      minDepart: raw.minDepart,
      floor: raw.floor,
      stayMin: raw.stayMin,
      notes: raw.notes,
      meal: raw.meal,
      mealNote: raw.mealNote,
      food: false,
      field: false,
      tasks: [],
      arriveSoc: 0,
      departSoc: 0,
      care: [],
    });
    clock += raw.minutes;
  });

  // State of charge stop by stop, from the engine's charge minutes (before food and field time is added).
  const startSoc = startSocFor(input, dayId);
  const socLegs: { endMile: number; eff: number }[] = [];
  let socEnd = 0;
  for (const leg of legs) {
    socEnd += leg.miles;
    const live = input.legEfficiency?.[leg.id];
    socLegs.push({ endMile: socEnd, eff: (live != null && Number.isFinite(live) && live > 0 ? live : SCENARIOS[dayScenario(input, dayId)].eff) * effScale(input) });
  }
  const middleStops = stops.filter((stop) => stop.kind === "charge" || stop.kind === "work");
  const trace = traceSoc({
    startSoc,
    justEnough: splitByNeed,
    legs: socLegs,
    totalMiles: day.miles,
    stops: middleStops.map((stop) => ({ mile: stop.mile, kind: stop.kind as "charge" | "work", minutes: stop.minutes, minDepart: stop.minDepart })),
  });
  stops[0].arriveSoc = startSoc;
  stops[0].departSoc = startSoc;
  middleStops.forEach((stop, i) => {
    stop.arriveSoc = trace.stops[i].arrive;
    stop.departSoc = trace.stops[i].depart;
  });
  stops[stops.length - 1].arriveSoc = trace.end;
  stops[stops.length - 1].departSoc = trace.end;
  let endSoc = trace.end;
  let lowest = trace.lowest;
  let lowestStopId = trace.lowestIndex >= 0 ? middleStops[trace.lowestIndex].id : stops[stops.length - 1].id;
  // The truck's live charge on the road: everything ahead of the truck is traced again from what it actually has,
  // each stop ahead adding only what the next stretch needs, and the clock moves with the new charge times.
  const anchor = input.liveAnchor?.dayId === dayId ? input.liveAnchor : null;
  if (anchor && anchor.mile > 0 && anchor.mile < day.miles) {
    const ahead = middleStops.filter((stop) => stop.mile > anchor.mile + 0.5);
    const sub = traceSoc({
      startSoc: anchor.soc,
      justEnough: true,
      legs: socLegs.filter((leg) => leg.endMile > anchor.mile).map((leg) => ({ endMile: leg.endMile - anchor.mile, eff: leg.eff })),
      totalMiles: day.miles - anchor.mile,
      stops: ahead.map((stop) => ({ mile: stop.mile - anchor.mile, kind: stop.kind as "charge" | "work", minutes: Math.max(stop.minutes, 1), minDepart: stop.minDepart })),
    });
    const kw = SCENARIOS[dayScenario(input, dayId)].chargeKw;
    ahead.forEach((stop, j) => {
      stop.arriveSoc = sub.stops[j].arrive;
      stop.departSoc = sub.stops[j].depart;
      if (stop.kind !== "charge") return;
      const minutes = chargeMinutes(stop.arriveSoc, stop.departSoc, kw);
      const delta = minutes - stop.minutes;
      stop.minutes = minutes;
      stop.chargeMin = minutes;
      stop.departAbs += delta;
      for (const later of stops.slice(stops.indexOf(stop) + 1)) {
        later.arriveAbs += delta;
        later.departAbs += delta;
      }
    });
    endSoc = sub.end;
    stops[stops.length - 1].arriveSoc = endSoc;
    stops[stops.length - 1].departSoc = endSoc;
    const behind = middleStops.filter((stop) => !ahead.includes(stop));
    const candidates = [...behind.map((stop) => ({ id: stop.id, soc: stop.arriveSoc })), ...ahead.map((stop) => ({ id: stop.id, soc: stop.arriveSoc })), { id: stops[stops.length - 1].id, soc: endSoc }];
    const low = candidates.reduce((a, b) => (b.soc < a.soc ? b : a));
    lowest = low.soc;
    lowestStopId = low.id;
  }
  // Thursday's LIVE: the truck leaves when the window ends, whatever the battery says, and the stops after it are
  // planned from the charge it picked up while parked. Delay before Santee shortens the stop instead of pushing it.
  const workS = stops.find((stop) => stop.kind === "work");
  const wEnd = day.workArrive?.windowEnd;
  if (workS && wEnd != null && legs.length > 1) {
    const sc = SCENARIOS[dayScenario(input, dayId)];
    const depart = Math.max(workS.arriveAbs + MIN_PARK_MIN, wEnd);
    const delta = depart - workS.departAbs;
    workS.departAbs = depart;
    workS.minutes = depart - workS.arriveAbs;
    workS.chargeMin = workS.minutes;
    for (const later of stops.slice(stops.indexOf(workS) + 1)) {
      later.arriveAbs += delta;
      later.departAbs += delta;
    }
    const pastWork = anchor != null && anchor.mile > workS.mile + 0.5 && anchor.mile < day.miles;
    if (!pastWork) workS.departSoc = chargeAfter(workS.arriveSoc, workS.minutes, sc.florenceKw);
    const fromMile = pastWork ? anchor!.mile : workS.mile;
    const fromSoc = pastWork ? anchor!.soc : workS.departSoc;
    const fromAbs = workS.departAbs + (pastWork ? driveBetween(workS.mile, fromMile) : 0);
    const nodes = chargerNodes();
    const named = corridorMiles(legs[1].from, legs[1].miles)
      .map((c) => ({ ...c, dayMile: workS.mile + c.mile, node: nodes.find((n) => n.id === c.id) }))
      // A charger the truck is sitting at (within a mile and a half) still counts: that's where it's charging.
      .filter((c) => c.node && c.dayMile > fromMile - 1.5);
    const post = planAfterWork({
      departSoc: fromSoc,
      miles: day.miles - fromMile,
      eff: socLegs[socLegs.length - 1].eff,
      kw: sc.chargeKw,
      chargers: named.map((c) => ({ id: c.id, mile: Math.max(0.1, c.dayMile - fromMile) })),
    });
    const arriveStop = stops[stops.length - 1];
    const keep = stops.filter((stop) => !(stop.kind === "charge" && stop.mile > fromMile + 0.5));
    let clock = fromAbs;
    let prev = fromMile;
    const fresh: ScheduleStop[] = post.stops.map((p) => {
      const mile = fromMile + p.mile;
      clock += driveBetween(prev, mile);
      prev = mile;
      const c = named.find((n) => n.id === p.id);
      const stop: ScheduleStop = {
        id: "",
        nodeId: p.id,
        kind: "charge",
        name: c?.node ? nameOnly(c.node.name) : "Supercharger, picked by the truck",
        mile,
        arriveAbs: clock,
        minutes: p.minutes,
        chargeMin: p.minutes,
        departAbs: clock + p.minutes,
        point: c?.node ? { lat: c.node.lat, lon: c.node.lon } : null,
        food: false,
        field: false,
        tasks: [],
        arriveSoc: p.arrive,
        departSoc: p.depart,
        care: [],
      };
      clock += p.minutes;
      return stop;
    });
    clock += driveBetween(prev, day.miles);
    arriveStop.arriveAbs = clock;
    arriveStop.departAbs = clock;
    arriveStop.arriveSoc = post.endSoc;
    arriveStop.departSoc = post.endSoc;
    const rebuilt = [...keep.slice(0, -1), ...fresh, arriveStop].sort((a, b) => a.mile - b.mile);
    stops.splice(0, stops.length, ...rebuilt);
    stops.forEach((stop, i) => {
      stop.id = `${dayId}-${i}`;
    });
    endSoc = post.endSoc;
    const low = stops
      .filter((stop) => stop.kind !== "depart")
      .reduce((a, b) => (b.arriveSoc < a.arriveSoc ? b : a));
    lowest = low.arriveSoc;
    lowestStopId = low.id;
  }
  const soc: DaySoc = {
    start: startSoc,
    end: endSoc,
    lowest,
    lowestStopId,
    buffer: SOC_TARGET,
    floor: SOC_FLOOR,
  };

  // Food goes to the stop nearest a mealtime, the dog field to the stop nearest the engine's field time.
  const middle = stops.filter((stop) => stop.kind === "charge" || stop.kind === "work");
  const pickNear = (target: number): ScheduleStop | undefined =>
    middle.reduce<ScheduleStop | undefined>((best, stop) => {
      const distance = Math.abs(stop.arriveAbs - target);
      return !best || distance < Math.abs(best.arriveAbs - target) ? stop : best;
    }, undefined);
  const meals = MEAL_CLOCKS.map((meal) => {
    const dayStart = day.departAbs - clockOf(day.departAbs);
    return [dayStart + meal, dayStart + 1440 + meal];
  }).flat();
  const mealTarget = meals
    .filter((abs) => abs >= day.departAbs && abs <= stops[stops.length - 1].arriveAbs)
    .sort((a, b) => a - b)[0];
  const foodStop = mealTarget != null ? pickNear(mealTarget) : undefined;
  // Field: a daylight stop with a checked field wins (a morning throw at the hotel, the Florence
  // block), then any daylight stop, then the engine's midday stop.
  const isLight = (abs: number) => clockOf(abs) >= day.sunrise && clockOf(abs) + FIELD_MIN <= day.sunset;
  const fieldTime = (stop: ScheduleStop) => stop.arriveAbs;
  const ranked = stops
    .filter((stop) => stop.kind !== "arrive" && isLight(fieldTime(stop)))
    .map((stop) => ({
      stop,
      score: (hasField(stop.nodeId) ? 0 : 1000) + Math.abs(fieldTime(stop) - day.fieldAbs) / 60,
    }))
    .sort((a, b) => a.score - b.score);
  const fieldStop = ranked[0]?.stop ?? pickNear(day.fieldAbs);
  const shift = (from: ScheduleStop, minutes: number) => {
    from.minutes += minutes;
    const index = stops.indexOf(from);
    from.departAbs += minutes;
    for (const later of stops.slice(index + 1)) {
      later.arriveAbs += minutes;
      later.departAbs += minutes;
    }
  };
  // With a fixed work window (Thursday's LIVE), Kat does the food run and walks Nash on the leash
  // during it. She has Brody too, so there's no field throw that day.
  const workStop = stops.find((stop) => stop.kind === "work");
  const windowed = day.workArrive?.windowEnd != null && workStop != null;
  const windowedWork = (stop: ScheduleStop) => windowed && stop === workStop;
  const fam = day.family;
  const famFits = fam != null && fam.stopMinutes.length === middle.length;
  if (windowed) {
    workStop.food = true;
  } else if (famFits) {
    // ROVER: the engine already placed the food run and the throw inside the charges.
    if (fam.foodIndex != null) middle[fam.foodIndex].food = true;
    else stops[stops.length - 1].food = true;
    if (fam.fieldIndex === "depart") stops[0].field = true;
    else if (fam.fieldIndex != null) middle[fam.fieldIndex].field = true;
    // Each shift only adds time that runs past this stop's charge, so the order doesn't matter.
    middle.forEach((stop, i) => {
      if (fam.extraAt[i] > 0) shift(stop, fam.extraAt[i]);
    });
    if (fam.departExtra > 0) shift(stops[0], fam.departExtra);
    if (fam.arriveExtra > 0) {
      const last = stops[stops.length - 1];
      last.arriveAbs += fam.arriveExtra;
      last.departAbs += fam.arriveExtra;
    }
  } else if (foodStop) {
    foodStop.food = true;
    shift(foodStop, TAKEOUT_MIN);
  } else {
    stops[stops.length - 1].food = true;
  }
  // Meal stops Nate planned (Sunday's Emporia lunch and Florence dinner) take the food run from wherever the engine put it.
  if (!windowed && stops.some((stop) => stop.meal)) {
    for (const stop of stops) stop.food = !!stop.meal;
  }
  if (!windowed && !famFits && fieldStop) {
    fieldStop.field = true;
    shift(fieldStop, FIELD_MIN);
  }
  // Without a middle stop the engine's food and field minutes still count; park them at the end.
  if (!windowed && !famFits && (!foodStop || !fieldStop)) {
    const last = stops[stops.length - 1];
    const extra = (foodStop ? 0 : TAKEOUT_MIN) + (fieldStop ? 0 : FIELD_MIN);
    last.arriveAbs += extra;
    last.departAbs += extra;
  }

  // ---- Stops added on the road, parked-time charging, and tiny top-ups ----
  const kwAt = (stop: ScheduleStop) => {
    const sc = SCENARIOS[dayScenario(input, dayId)];
    const peak = stop.nodeId ? (maybeNode(stop.nodeId) as { kw?: number } | undefined)?.kw : undefined;
    return stop.kind === "work" || (peak != null && peak <= V2_PEAK_KW) ? sc.florenceKw : sc.chargeKw;
  };
  const windowedWorkStop = (stop: ScheduleStop) => stop.kind === "work" && day.workArrive?.windowEnd != null;
  // Moves the clock for every stop from fromIndex on. A timed work stop (LIVE) leaves when its window ends, so a change
  // before it lengthens or shortens the time parked there instead, and the charge it leaves with follows.
  const moveTimes = (fromIndex: number, minutes: number) => {
    if (Math.abs(minutes) < 1e-9) return;
    for (let j = fromIndex; j < stops.length; j += 1) {
      const later = stops[j];
      if (windowedWorkStop(later)) {
        later.arriveAbs += minutes;
        later.minutes = Math.max(MIN_PARK_MIN, later.departAbs - later.arriveAbs);
        const old = later.departSoc;
        later.departSoc = Math.max(later.arriveSoc, chargeAfter(later.arriveSoc, later.minutes, kwAt(later)));
        if (Math.abs(later.departSoc - old) > 1e-9) carry(j + 1, later.departSoc - old);
        return;
      }
      later.arriveAbs += minutes;
      later.departAbs += minutes;
    }
  };
  // Carries a change in charge forward. A plain charge stop keeps its target, so it needs more or less time and the
  // change stops there; a timed work stop charges for its fixed time, so the change carries through it.
  const carry = (fromIndex: number, delta: number) => {
    let d = delta;
    for (let j = fromIndex; j < stops.length && Math.abs(d) > 1e-9; j += 1) {
      const stop = stops[j];
      stop.arriveSoc += d;
      if (stop.kind === "charge") {
        const before = stop.chargeMin;
        if (stop.arriveSoc >= stop.departSoc) stop.departSoc = stop.arriveSoc;
        const need = chargeMinutes(stop.arriveSoc, stop.departSoc, kwAt(stop));
        stop.chargeMin = need;
        // Time the family needed anyway (a food run past the charge) stays; only the charge itself moves the clock.
        const familyNeed = stop.minutes > before + 0.5 ? stop.minutes : 0;
        const newMinutes = Math.max(need, familyNeed);
        const shiftBy = newMinutes - stop.minutes;
        stop.minutes = newMinutes;
        stop.departAbs += shiftBy;
        moveTimes(j + 1, shiftBy);
        return;
      }
      if (stop.kind === "work" && day.workArrive?.windowEnd != null) {
        const old = stop.departSoc;
        stop.departSoc = Math.max(stop.arriveSoc, chargeAfter(stop.arriveSoc, stop.minutes, kwAt(stop)));
        d = stop.departSoc - old;
        continue;
      }
      stop.departSoc += d;
    }
  };
  // 0. A morning planned at the hotel (Sunday from Aberdeen): no charge the night before, so the day starts from last
  //    night's arrival. The truck charges over breakfast at the Supercharger nearby, then the stop on the way out, and
  //    the road starts after both. The rest of the day was traced from a full battery; it moves to the morning's level.
  const morning = morningAt(chain[0]);
  const prevDayId = PREV_DAY[dayId];
  let morningFrom: number | null = null;
  if (morning && prevDayId && stops.length > 2 && !(anchor && anchor.dayId === dayId) && chainsForPlan(input)[prevDayId].at(-1) === chain[0]) {
    const charger = maybeNode(morning.charger) as ({ id: string; name: string; lat: number; lon: number; kw?: number } | undefined);
    const fromSoc = daySchedule(plan, input, prevDayId).soc.end;
    if (charger && fromSoc < morning.toSoc - 0.005) {
      morningFrom = fromSoc;
      const sc = SCENARIOS[dayScenario(input, dayId)];
      const rate = (charger.kw ?? V2_PEAK_KW) <= V2_PEAK_KW ? sc.florenceKw : sc.chargeKw;
      // The charger can be down the road (Sunday from Newark: the Abingdon Wawa, 37 miles on).
      const atChargerSoc = fromSoc - kwhBetween(socLegs, 0, morning.chargerMile) / PACK_KWH;
      const chargeMin = chargeMinutes(atChargerSoc, morning.toSoc, rate);
      const leave = stops[0].departAbs;
      const atCharger = leave + morning.toChargerMin;
      const added: ScheduleStop[] = [
        {
          id: "",
          nodeId: charger.id,
          kind: "charge",
          name: nameOnly(charger.name),
          mile: morning.chargerMile,
          arriveAbs: atCharger,
          minutes: chargeMin,
          chargeMin,
          departAbs: atCharger + chargeMin,
          point: { lat: charger.lat, lon: charger.lon },
          food: false,
          field: false,
          tasks: [],
          arriveSoc: atChargerSoc,
          departSoc: morning.toSoc,
          care: [],
          morning: "charge",
        },
      ];
      let rejoin = atCharger + chargeMin;
      const errand = morning.errand;
      if (errand) {
        const opens = leave - clockOf(leave) + parseClock(errand.opens);
        const arriveAbs = Math.max(rejoin + errand.driveMin, opens);
        added.push({
          id: "",
          nodeId: null,
          kind: "extra",
          name: errand.label,
          mile: morning.chargerMile,
          arriveAbs,
          minutes: errand.minutes,
          chargeMin: 0,
          departAbs: arriveAbs + errand.minutes,
          point: null,
          food: false,
          field: false,
          tasks: [],
          arriveSoc: morning.toSoc,
          departSoc: morning.toSoc,
          care: [],
          morning: "errand",
        });
        rejoin = arriveAbs + errand.minutes + errand.rejoinMin;
      }
      stops[0].arriveSoc = fromSoc;
      stops[0].departSoc = fromSoc;
      soc.start = fromSoc;
      stops.splice(1, 0, ...added);
      const after = 1 + added.length;
      moveTimes(after, rejoin - atCharger);
      carry(after, morning.toSoc - startSoc);
    }
  }
  // 1. Stops added on the road.
  for (const extra of (input.extraStops ?? []).filter((e) => e.dayId === dayId).sort((a, b) => a.mile - b.mile)) {
    const nextIndex = stops.findIndex((stop, i) => i > 0 && stop.mile >= extra.mile);
    if (nextIndex <= 0) continue;
    const prev = stops[nextIndex - 1];
    const next = stops[nextIndex];
    const span = Math.max(1e-6, next.mile - prev.mile);
    const frac = Math.min(1, Math.max(0, (extra.mile - prev.mile) / span));
    const arriveSoc = prev.departSoc + (next.arriveSoc - prev.departSoc) * frac;
    const arriveAbs = prev.departAbs + (next.arriveAbs - prev.departAbs) * frac;
    const sc = SCENARIOS[dayScenario(input, dayId)];
    const departSoc = extra.charging ? Math.max(arriveSoc, chargeAfter(arriveSoc, extra.minutes, sc.chargeKw)) : arriveSoc;
    const added: ScheduleStop = {
      id: "",
      nodeId: null,
      kind: "extra",
      name: extra.label,
      mile: extra.mile,
      arriveAbs,
      minutes: extra.minutes,
      chargeMin: extra.charging ? extra.minutes : 0,
      departAbs: arriveAbs + extra.minutes,
      point: null,
      food: false,
      field: false,
      tasks: [],
      arriveSoc,
      departSoc,
      care: [],
    };
    stops.splice(nextIndex, 0, added);
    moveTimes(nextIndex + 1, extra.minutes);
    if (departSoc > arriveSoc) carry(nextIndex + 1, departSoc - arriveSoc);
  }
  // Late at night (9 PM to 5 AM) the family has eaten and nothing much is open, so no food run or dog field is planned.
  stops.forEach((stop, i) => {
    const clock = clockOf(stop.arriveAbs);
    if (!(clock >= 21 * 60 || clock < 5 * 60) || !(stop.food || stop.field)) return;
    stop.food = false;
    stop.field = false;
    // The stop was held for them; without them it's only as long as the charge.
    if (stop.kind === "charge" && stop.minutes > stop.chargeMin + 0.5) {
      const cut = stop.minutes - stop.chargeMin;
      stop.minutes = stop.chargeMin;
      stop.departAbs -= cut;
      moveTimes(i + 1, -cut);
    }
  });
  // Halftime: a long midday break (Sunday's 90 minutes for lunch and a walk with Nash) at the charge stop nearest the
  // day's halfway point. It takes over lunch and the walk from any stop near it, and the truck charges the whole time.
  const halfMin = input.halftime?.[dayId];
  if (halfMin && halfMin > 0) {
    // Halfway through the day, but it's lunch too, so no later than 1:00 PM.
    const dayStart = stops[0].departAbs - clockOf(stops[0].departAbs);
    const mid = Math.min((stops[0].departAbs + stops[stops.length - 1].arriveAbs) / 2, dayStart + 13 * 60);
    // Nearest the middle, but a stop with three places open for lunch wins if it's within 75 minutes of the nearest.
    const openFood = (stop: ScheduleStop) =>
      foodAt(placesFor(stop.nodeId).food, stop.arriveAbs, stop.arriveAbs + halfMin).filter((r) => r.state === "open" || r.state === "closing").length;
    const score = (stop: ScheduleStop) => Math.abs(stop.arriveAbs - mid) - (openFood(stop) >= 3 ? 75 : 0);
    let best = -1;
    stops.forEach((stop, i) => {
      if (stop.kind === "charge" && (best < 0 || score(stop) < score(stops[best]))) best = i;
    });
    // A charger Nate picked for halftime (Potomac Mills) wins over the timing score.
    const picked = stops.findIndex((stop) => stop.kind === "charge" && (maybeNode(stop.nodeId) as { halftime_pick?: boolean } | undefined)?.halftime_pick);
    if (picked > 0) best = picked;
    if (best > 0) {
      const stop = stops[best];
      for (const other of stops) {
        if (other !== stop && Math.abs(other.arriveAbs - stop.arriveAbs) < 240) {
          other.food = false;
          other.field = false;
        }
      }
      const more = Math.max(0, halfMin - stop.minutes);
      stop.minutes += more;
      stop.departAbs += more;
      stop.food = true;
      stop.field = true;
      stop.halftime = true;
      moveTimes(best + 1, more);
    }
  }
  // A stop Nate planned a set stay for (Sunday's hour at Florence): it's the dinner stop, held at least that long.
  stops.forEach((stop, i) => {
    if (stop.kind !== "charge" || !stop.stayMin) return;
    stop.food = true;
    const more = Math.max(0, stop.stayMin - stop.minutes);
    if (more <= 0) return;
    stop.minutes += more;
    stop.departAbs += more;
    moveTimes(i + 1, more);
  });
  // 2. Parked time is charging time: a stop held past its charge for food or the throw keeps charging, to 90%.
  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i];
    if (stop.kind !== "charge" || stop.minutes <= stop.chargeMin + 3) continue;
    const filled = chargeAfter(stop.arriveSoc, stop.minutes, kwAt(stop));
    if (filled <= stop.departSoc + 0.005) continue;
    const gain = filled - stop.departSoc;
    stop.departSoc = filled;
    // It's on the charger the whole stop now.
    stop.chargeMin = stop.minutes;
    carry(i + 1, gain);
  }
  const mergeTiny = () => {
  // 3. A charge stop that adds under 5% isn't worth the exit. Skip it when the next charger is still in reach,
    //    or fold its charge into the stop before.
    for (let i = 1; i < stops.length - 1; i += 1) {
      const stop = stops[i];
      if (stop.kind !== "charge" || stop.food || stop.field) continue;
      const gain = stop.departSoc - stop.arriveSoc;
      if (gain >= 0.05) continue;
      const next = stops[i + 1];
      const floorNext = SOC_TARGET - 0.005;
      let prevIndex = -1;
      for (let k = i - 1; k > 0; k -= 1) if (stops[k].kind === "charge") { prevIndex = k; break; }
      const prev = prevIndex > 0 ? stops[prevIndex] : null;
      if (next.arriveSoc - gain >= floorNext) {
        stops.splice(i, 1);
        moveTimes(i, -stop.minutes);
        carry(i, -gain);
        i -= 1;
      } else if (prev && prev.departSoc + gain <= PARKED_FILL_MAX) {
        const before = prev.chargeMin;
        prev.departSoc += gain;
        prev.chargeMin = chargeMinutes(prev.arriveSoc, prev.departSoc, kwAt(prev));
        const more = Math.max(0, prev.chargeMin - Math.max(before, prev.minutes));
        prev.minutes += more;
        prev.departAbs += more;
        moveTimes(prevIndex + 1, more);
        for (let k = prevIndex + 1; k < i; k += 1) {
          stops[k].arriveSoc += gain;
          stops[k].departSoc += gain;
        }
        stops.splice(i, 1);
        moveTimes(i, -stop.minutes);
        i -= 1;
      }
    }
  };
  mergeTiny();
  // 4. A hop that would land under the 20% buffer gets a charger the truck picks, where the charge reaches 20%, sized
  //    for the rest of that hop. It covers legs whose named stops were spaced for a better efficiency than today's.
  //    Only on the way home and only without the truck's live charge, which shows what's really happening.
  const fillGaps = (dayId === "MON" || dayId === "TUE" || dayId === "WEDR") && !(anchor && anchor.dayId === dayId);
  for (let i = 1; fillGaps && i < stops.length; i += 1) {
    const stop = stops[i];
    const prev = stops[i - 1];
    if (stop.arriveSoc >= (stop.floor ?? SOC_TARGET) - 0.005 || prev.departSoc <= SOC_TARGET || stop.mile - prev.mile < 20) continue;
    const rate = (prev.departSoc - stop.arriveSoc) / (stop.mile - prev.mile);
    if (rate <= 0) continue;
    const mile = prev.mile + (prev.departSoc - SOC_TARGET) / rate;
    if (mile - prev.mile < 10 || stop.mile - mile < 5) continue;
    // Enough for the rest of this hop, or for the rest of the day if that still fits in the fast range.
    const toEnd = SOC_TARGET + rate * (stops[stops.length - 1].mile - mile) + 0.005;
    const depart = Math.min(SOC_MAX, toEnd <= SOC_MAX ? toEnd : SOC_TARGET + rate * (stop.mile - mile) + 0.005);
    const sc = SCENARIOS[dayScenario(input, dayId)];
    const minutes = chargeMinutes(SOC_TARGET, depart, sc.chargeKw);
    const frac = (mile - prev.mile) / (stop.mile - prev.mile);
    const arriveAbs = prev.departAbs + (stop.arriveAbs - prev.departAbs) * frac;
    stops.splice(i, 0, {
      id: "",
      nodeId: null,
      kind: "charge",
      name: "Supercharger, picked by the truck",
      mile,
      arriveAbs,
      minutes,
      chargeMin: minutes,
      departAbs: arriveAbs + minutes,
      point: null,
      food: false,
      field: false,
      tasks: [],
      arriveSoc: SOC_TARGET,
      departSoc: depart,
      care: [],
    });
    moveTimes(i + 1, minutes);
    carry(i + 1, depart - rate * (stop.mile - mile) - stop.arriveSoc);
  }
  mergeTiny();
  stops.forEach((stop, i) => {
    stop.id = `${dayId}-${i}`;
  });
  endSoc = stops[stops.length - 1].arriveSoc;
  {
    const low = stops.filter((stop) => stop.kind !== "depart").reduce((a, b) => (b.arriveSoc < a.arriveSoc ? b : a));
    lowest = low.arriveSoc;
    lowestStopId = low.id;
    soc.end = endSoc;
    soc.lowest = lowest;
    soc.lowestStopId = lowestStopId;
  }

  // Family needs at each stop.
  let longest = 0;
  let lastFeed = day.departAbs;
  // The overnight charge starts from the final arrival time, so it's set after food and field time move the stops.
  const last = stops[stops.length - 1];
  last.overnight = overnightCharge(last.nodeId, last.arriveAbs, endSoc, input, dayId);
  stops.forEach((stop, i) => {
    const tasks: FamilyTask[] = [];
    if (i > 0) {
      const stretch = stop.arriveAbs - stops[i - 1].departAbs;
      longest = Math.max(longest, stretch);
      if (stretch > BRODY_STRETCH_MIN) {
        tasks.push({
          who: "Brody",
          text: `${Math.round(stretch / 6) / 10} hours since the last stop, past the two-to-three-hour target. Add a short break if he's awake and restless.`,
          alert: stretch > BRODY_ALERT_MIN,
          stretch: true,
          short: "Long stretch for Brody",
        });
      }
    }
    if (stop.kind === "charge" || stop.kind === "work") {
      tasks.push({ who: "Brody", text: "Out of the seat, a stretch and a diaper check." });
      if (stop.kind === "work" && day.workArrive?.windowEnd != null) {
        tasks.push({ who: "Everyone", text: "Nate's on LIVE here. Kat takes Brody, walks Nash and does the food run while the truck charges." });
      }
      if (stop.food || stop.arriveAbs - lastFeed >= 150) {
        tasks.push({ who: "Brody", text: "Feed him here. Feeds happen at stops only: he's rear-facing, so choking would be silent and out of sight." });
        lastFeed = stop.arriveAbs;
      }
      const dark = clockOf(stop.arriveAbs) > day.sunset || clockOf(stop.arriveAbs) < day.sunrise;
      if (stop.halftime) {
        tasks.splice(tasks[0]?.stretch ? 1 : 0, 0, {
          who: "Everyone",
          text:
            (maybeNode(stop.nodeId) as { halftime_note?: string } | undefined)?.halftime_note ??
            `Halftime: ${Math.round(stop.minutes)} min for lunch and a walk. The truck charges the whole time, so the stops after it get shorter.`,
        });
        tasks.push({ who: "Nash", text: dark ? "Leashed walk in a lit area." : "A real walk on a park path (Find a park, above), plus a few throws if there's grass." });
      } else if (stop.kind === "work" && day.workArrive?.windowEnd != null) {
        tasks.push({ who: "Nash", text: "Kat walks him on the leash with Brody along. No throw today." });
      } else if (stop.field) {
        tasks.push(
          dark
            ? { who: "Nash", text: "Field time falls after dark. Use a leashed walk in a lit area.", alert: true, short: "Field after dark" }
            : { who: "Nash", text: "Nash's throw: a handful of frisbee throws at the field listed above." },
        );
      } else {
        tasks.push({ who: "Nash", text: dark ? "Leashed walk in a lit area." : "Sniff walk on the leash." });
      }
      tasks.push({ who: "Minnie", text: stop.minutes >= 20 ? "Water, and offer the litter pan in the carrier." : "Offer water." });
      if (day.family && stop.kind === "charge") tasks.splice(tasks[0]?.stretch ? 1 : 0, 0, { who: "Everyone", text: chargeWindowPlan(stop) });
      if (stop.food && !(stop.kind === "work" && day.workArrive?.windowEnd != null)) {
        tasks.push({
          who: "Everyone",
          text: `Food run: one adult goes in. Pet Mode holds the cabin for ${stop.field ? "Minnie while Nash is out with the other adult" : "Nash and Minnie"}. It warns below 20% battery and needs cell signal on both the truck and the phone.`,
        });
      }
    }
    if (stop.kind === "arrive") {
      if (clockOf(stop.arriveAbs) >= 21 * 60 || clockOf(stop.arriveAbs) < 4 * 60) {
        tasks.push({
          who: "Everyone",
          text: "Late arrival: call the hotel ahead (CALL under the hotel) to confirm late check-in with a dog and a cat.",
          alert: true,
          short: "Late check-in",
          lateDesk: true,
        });
      }
      tasks.push({ who: "Everyone", text: "Coat goes on Brody at the door, never under the harness." });
      tasks.push({ who: "Minnie", text: "Carrier comes in first, with her litter and water." });
      const night = stop.overnight;
      if (night) {
        tasks.push({
          who: "Everyone",
          text:
            `Charge tonight: once everyone's checked in, one adult takes the truck to ${night.name}, ${night.miles} mi away, ` +
            `${Math.round(night.fromSoc * 100)}% to ${Math.round(night.toSoc * 100)}%. About ${Math.round(night.totalMin)} min round trip, back about ${formatClock(night.doneAbs)}.` +
            dinnerDuringCharge(night.doneAbs - night.totalMin) +
            (night.hotelEv ? " Or plug in at the hotel's own EV charger overnight." : ""),
        });
      }
    }
    // A halftime Nate planned for a place (Potomac Mills): everyone stays together, so no split food run or field throw.
    const pickNote = stop.halftime ? (maybeNode(stop.nodeId) as { halftime_note?: string } | undefined)?.halftime_note : undefined;
    if (pickNote) {
      for (let t = tasks.length - 1; t >= 0; t -= 1) {
        const task = tasks[t];
        if (task.who === "Everyone" && /^Food run:/.test(task.text)) tasks.splice(t, 1);
        else if (task.who === "Everyone" && /min on the charger/.test(task.text)) task.text = `${Math.round(stop.minutes)} min on the charger: you stay together the whole time, and the truck is full before you leave.`;
        else if (task.who === "Nash") task.text = "Walks the mall with you on the leash; a bathroom break on the grass by the lot before you go in and before you leave.";
        else if (task.who === "Minnie") task.text = "Water and the litter pan first, then she stays in the truck with Pet Mode on while you're inside. Pet Mode needs cell signal on both the truck and the phone.";
      }
    }
    if (stop.morning === "charge" && morning) {
      tasks.unshift({ who: "Everyone", text: morning.breakfast });
      tasks.push({ who: "Brody", text: /before leaving/.test(morning.breakfast) ? "Fed at the hotel; a stretch and a diaper check here." : "Breakfast feed here, on the charger." });
    }
    if (stop.kind === "arrive" && morningAt(stop.nodeId)) {
      tasks.push({
        who: "Everyone",
        text: "No charge tonight. Straight to bed: the truck charges in the morning at the Supercharger nearby, over breakfast.",
      });
    }
    // A meal picked up on the way (Cracker Barrel before the Emporia charger): no split food run, no throw, just a pee break at the pickup.
    if (stop.mealNote) {
      for (let t = tasks.length - 1; t >= 0; t -= 1) {
        const task = tasks[t];
        if (task.who === "Everyone" && /^Food run:/.test(task.text)) tasks.splice(t, 1);
        else if (task.who === "Everyone" && /min on the charger/.test(task.text))
          task.text = `${Math.round(stop.minutes)} min on the charger: you eat the lunch you picked up while the truck charges.`;
        else if (task.who === "Nash") task.text = "His pee break is on the grass at the pickup, before the charger. A quick potty break here only if he needs it.";
      }
      stop.field = false;
      tasks.splice(tasks[0]?.stretch ? 1 : 0, 0, { who: "Everyone", text: stop.mealNote });
    }
    if (stop.notes?.length) {
      const at = tasks[0]?.stretch ? 1 : 0;
      tasks.splice(at, 0, ...stop.notes.map((text) => ({ who: "Everyone" as const, text })));
    }
    stop.tasks = tasks;
    stop.care = careFor(stop, i > 0 ? stop.arriveAbs - stops[i - 1].departAbs : 0, tasks, day, windowedWork(stop));
  });

  const checklist: ChecklistItem[] = [
    {
      who: "Brody",
      text: "Brody's coat off",
      sub: "Straps pass the pinch test",
      info: "Pinch test: at his collarbone, you shouldn't be able to pinch any slack in the strap.",
    },
    { who: "Minnie", text: "Minnie's carrier latched and belted" },
    { who: "Nash", text: "Nash clipped into his harness" },
    morningFrom != null && morning
      ? {
          who: "Truck",
          text: `Truck at about ${Math.round(morningFrom * 100)}%, not charged last night`,
          sub: `It charges to ${Math.round(morning.toSoc * 100)}% over breakfast, first stop of the day`,
        }
      : {
          who: "Truck",
          text: `Truck charged to ${Math.round(startSoc * 100)}%`,
          sub: dayId === "WED" ? "Charged at home" : dayId === "MON" ? "Charged in Bethany during the stay" : "Charged last night near the hotel",
        },
    { who: "Supplies", text: "Water, food and litter pan in reach" },
  ];
  if (windowed && workStop) {
    const range = input.workWindow ?? { start: "13:00", end: "15:00" };
    checklist.push({
      who: "Supplies",
      text: "Laptop and phone charged for LIVE",
      sub: `${formatClock(parseClock(range.start))} to ${formatClock(parseClock(range.end))} from ${nameOnly(workStop.name).replace(/\s*[–-].*$/, "")}`,
    });
  }

  // Trace the outline through every stop with a known point (chargers, Florence, the bridge) so
  // tracking follows the real corridor, not a straight line between overnights.
  const marks: { mile: number; point: LatLon }[] = line.map((point, i) => ({ mile: lineMiles[i], point }));
  for (const stop of stops) {
    if (stop.point && stop.kind === "charge") marks.push({ mile: stop.mile, point: stop.point });
  }
  marks.sort((a, b) => a.mile - b.mile);
  // Bend the outline along the interstate where long legs between stops cut corners.
  const base = [...marks];
  for (const shape of corridorShape(route)) {
    let best = { miles: Infinity, mile: 0 };
    for (let i = 1; i < base.length; i += 1) {
      const a = base[i - 1];
      const b = base[i];
      const hit = projectOnto(shape, a.point, b.point);
      if (hit.miles < best.miles) best = { miles: hit.miles, mile: a.mile + hit.t * (b.mile - a.mile) };
    }
    const inside = best.mile > base[0].mile + 5 && best.mile < base[base.length - 1].mile - 5;
    if (best.miles < 40 && inside) marks.push({ mile: best.mile, point: shape });
  }
  marks.sort((a, b) => a.mile - b.mile);
  const traced = marks.filter((mark, i) => i === 0 || mark.mile - marks[i - 1].mile > 0.5);
  const tracedLine = traced.map((mark) => mark.point);
  const tracedMiles = traced.map((mark) => mark.mile);

  // Name a rest area for each stretch past Brody's target, so "add a short break" has a place and a time.
  const breaks: DaySchedule["breaks"] = [];
  stops.forEach((stop, i) => {
    if (i === 0) return;
    const prev = stops[i - 1];
    if (stop.arriveAbs - prev.departAbs <= BRODY_STRETCH_MIN) return;
    const suggestion = suggestBreak(dayId, tracedLine, tracedMiles, prev, stop);
    if (!suggestion) return;
    breaks.push({ beforeStop: i, suggestion });
    const task = stop.tasks.find((t) => t.who === "Brody" && t.stretch);
    if (task) {
      const hours = (m: number) => `${Math.round(m / 6) / 10}h`;
      task.text = `${Math.round((stop.arriveAbs - prev.departAbs) / 6) / 10} hours since the last stop, past the two-to-three-hour target. If he's awake and restless, take ${BREAK_MIN} minutes at ${suggestion.spot.name} (${hours(suggestion.before)} in, then ${hours(suggestion.after)} to go).`;
    }
  });

  return {
    dayId,
    day,
    stops,
    soc,
    line: tracedLine,
    lineMiles: tracedMiles,
    breaks,
    totalMiles: day.miles,
    longestStretch: longest,
    checklist,
  };
}

/** Badges for the stop card: one word each for Brody, Nash and Minnie, read from the same rules as the task list. */
/** One line on what fills this charge: who does what while the truck is plugged in. */
export function chargeWindowPlan(stop: ScheduleStop): string {
  const charge = Math.round(stop.chargeMin);
  const extra = Math.round(stop.minutes - stop.chargeMin);
  const wait = extra >= 2 ? ` The truck's done first, so plan on about ${extra} more min for the food.` : "";
  if (stop.food && stop.field) {
    return `${charge} min on the charger. One of you does the food run (about ${TAKEOUT_MIN} min) while the other takes Nash for his throw with Brody along (about ${FIELD_MIN} min).${wait}`;
  }
  if (stop.food) {
    return `${charge} min on the charger. One of you does the food run (about ${TAKEOUT_MIN} min) while the other walks Nash and changes Brody.${wait}`;
  }
  if (stop.field) {
    return `${charge} min on the charger: Nash's throw (about ${FIELD_MIN} min) while the other changes Brody.${wait}`;
  }
  if (charge >= 25) {
    return `${charge} min on the charger: room for a real walk with Nash, a bathroom run and a snack or coffee.`;
  }
  return `${charge} min on the charger: a quick potty walk for Nash, a diaper check for Brody and a bathroom run.`;
}

/** At an early evening hotel charge, dinner pickup fits inside the wait. */
function dinnerDuringCharge(startAbs: number): string {
  const clock = clockOf(startAbs);
  if (clock >= 16 * 60 + 30 && clock <= 20 * 60 + 30) return " Pick up dinner near the charger while it charges.";
  if (clock < 16 * 60 + 30) return " It's early, so you could wait and pair it with a dinner run after 5.";
  return "";
}

function careFor(stop: ScheduleStop, stretch: number, tasks: FamilyTask[], day: DayPlan, windowed: boolean): CareBadge[] {
  if (stop.kind === "depart") return [];
  const dark = clockOf(stop.arriveAbs) > day.sunset || clockOf(stop.arriveAbs) < day.sunrise;
  const long = stretch > BRODY_STRETCH_MIN;
  const tag = long ? `${Math.round(stretch / 6) / 10} h` : undefined;
  if (stop.kind === "arrive") {
    return [
      { who: "Brody", word: "Coat", sub: "At the door", tag, alert: stretch > BRODY_ALERT_MIN },
      { who: "Nash", word: "Walk", sub: dark ? "Leash, lit" : "Leash" },
      { who: "Minnie", word: "Carrier", sub: "In first" },
    ];
  }
  const fed = tasks.some((task) => task.who === "Brody" && /^Feed him/.test(task.text));
  const nash: CareBadge = windowed
    ? { who: "Nash", word: "Walk", sub: "Leash, with Kat" }
    : stop.field && !dark
      ? { who: "Nash", word: "Throw", sub: "Field" }
      : { who: "Nash", word: "Walk", sub: dark ? "Leash, lit" : "Leash", alert: stop.field && dark };
  return [
    { who: "Brody", word: fed ? "Feed" : "Stretch", sub: "Diaper", tag, alert: stretch > BRODY_ALERT_MIN },
    nash,
    { who: "Minnie", word: "Water", sub: stop.minutes >= 20 ? "Litter pan" : "Short stop" },
  ];
}

/** Planned clock at a mile along the day: driving between stops, standing still while parked. */
export function plannedAbsAtMile(schedule: DaySchedule, mile: number): number {
  const { stops } = schedule;
  if (mile <= 0) return stops[0].departAbs;
  for (let i = 1; i < stops.length; i += 1) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (mile <= next.mile) {
      const span = next.mile - prev.mile;
      const t = span > 0 ? (mile - prev.mile) / span : 1;
      return prev.departAbs + t * (next.arriveAbs - prev.departAbs);
    }
  }
  return stops[stops.length - 1].arriveAbs;
}

/**
 * The engine flags a dark dog field from its midday estimate. When the schedule found a
 * daylight stop for the throw (home before leaving, a morning at the hotel), that flag is
 * handled, so it becomes a note.
 */
export function scheduleFlags(schedule: DaySchedule): { flags: DayPlan["flags"]; fieldMoved: ScheduleStop | null } {
  const day = schedule.day;
  const fieldStop = schedule.stops.find((stop) => stop.field) ?? null;
  const clock = (abs: number) => ((abs % 1440) + 1440) % 1440;
  const light =
    fieldStop != null && clock(fieldStop.arriveAbs) >= day.sunrise && clock(fieldStop.arriveAbs) + FIELD_MIN <= day.sunset;
  if (!light) return { flags: day.flags, fieldMoved: null };
  return { flags: day.flags.filter((flag) => flag.ruleId !== "DAYLIGHT_FIELDS"), fieldMoved: fieldStop };
}

export function scheduleTone(schedule: DaySchedule): "ok" | "warn" | "fail" {
  const { flags } = scheduleFlags(schedule);
  if (flags.some((flag) => flag.severity === "fail")) return "fail";
  if (flags.some((flag) => flag.severity === "warn")) return "warn";
  return "ok";
}

/** Points on the interstate the trip follows, south to north. Used only to bend the tracking outline. */
const I95_SOUTH: LatLon[] = [
  { lat: 26.71, lon: -80.11 }, // West Palm Beach
  { lat: 27.45, lon: -80.4 }, // Fort Pierce
  { lat: 28.08, lon: -80.7 }, // Melbourne
  { lat: 28.61, lon: -80.87 }, // Titusville
  { lat: 29.21, lon: -81.1 }, // Daytona Beach
  { lat: 29.91, lon: -81.41 }, // St. Augustine
  { lat: 30.33, lon: -81.66 }, // Jacksonville
  { lat: 30.8, lon: -81.69 }, // Kingsland
  { lat: 31.17, lon: -81.49 }, // Brunswick
  { lat: 32.1, lon: -81.25 }, // Savannah
  { lat: 32.74, lon: -80.86 }, // Yemassee
  { lat: 33.53, lon: -80.4 }, // Santee
  { lat: 34.62, lon: -79.05 }, // Lumberton
  { lat: 35.05, lon: -78.9 }, // Fayetteville
  { lat: 35.62, lon: -78.36 }, // Smithfield
  { lat: 35.97, lon: -77.83 }, // Rocky Mount
  { lat: 36.45, lon: -77.66 }, // Roanoke Rapids
  { lat: 37.2, lon: -77.39 }, // Petersburg
  { lat: 37.54, lon: -77.43 }, // Richmond
  { lat: 38.0, lon: -77.47 }, // Ladysmith
  { lat: 38.3, lon: -77.51 }, // Fredericksburg
  { lat: 38.53, lon: -77.36 }, // Dumfries
  { lat: 38.78, lon: -77.18 }, // Springfield
  { lat: 39.1, lon: -76.84 }, // Laurel
  { lat: 39.27, lon: -76.66 }, // Baltimore
  { lat: 39.52, lon: -76.2 }, // Aberdeen
  { lat: 39.69, lon: -75.6 }, // Delaware Memorial Bridge approach
  { lat: 40.22, lon: -74.66 }, // New Jersey Turnpike, Hamilton
  { lat: 40.52, lon: -74.37 }, // Turnpike at Edison
];
const I287_NORTH: LatLon[] = [
  { lat: 40.58, lon: -74.57 }, // Bridgewater
  { lat: 40.8, lon: -74.45 }, // Morristown
  { lat: 41.05, lon: -74.2 }, // Mahwah
  { lat: 41.04, lon: -73.72 }, // White Plains
  { lat: 41.07, lon: -73.53 }, // Stamford area, Merritt Parkway
  { lat: 41.24, lon: -73.12 }, // Route 8 toward Waterbury
];
const I95_NORTH: LatLon[] = [
  { lat: 40.66, lon: -74.19 }, // Elizabeth
  { lat: 40.85, lon: -73.95 }, // George Washington Bridge
  { lat: 40.93, lon: -73.79 }, // New Rochelle
  { lat: 41.05, lon: -73.53 }, // Stamford
  { lat: 41.18, lon: -73.19 }, // Bridgeport
];

function corridorShape(route: "I95" | "BYPASS"): LatLon[] {
  return [...I95_SOUTH, ...(route === "BYPASS" ? I287_NORTH : I95_NORTH)];
}

function projectOnto(point: LatLon, a: LatLon, b: LatLon): { t: number; miles: number } {
  const latScale = 69.093;
  const lonScale = latScale * Math.cos((point.lat * Math.PI) / 180);
  const bx = (b.lon - a.lon) * lonScale;
  const by = (b.lat - a.lat) * latScale;
  const px = (point.lon - a.lon) * lonScale;
  const py = (point.lat - a.lat) * latScale;
  const len2 = bx * bx + by * by;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
  const dx = px - t * bx;
  const dy = py - t * by;
  return { t, miles: Math.sqrt(dx * dx + dy * dy) };
}
