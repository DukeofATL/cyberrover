import placesJson from "../data/places.json";
import graphJson from "../data/trip-graph.json";
import { addRanges, legRange } from "./ranges";
import { chargeMinutes, fillStopMiles, reachStop, traceSoc } from "./soc";
import { MIN_PARK_MIN, SETUP_MIN, chargeAfter, corridorMiles, planAfterWork } from "./afterwork";
import { formatClock, formatHours, formatPercent, formatSignedMiles, formatSignedMinutes, weekdayName } from "./format";
import {
  effScale,
  startSocFor,
  BYPASS_NOTE,
  I95_NOTE,
  DAY_META,
  DAY_ORDER,
  dayScenario,
  FIELD_MIN,
  FRI_HARD_MIN,
  FRI_SOFT_MIN,
  LIMIT_HOURS,
  MIN_REST_MIN,
  NEAR_HOURS,
  OVERHEAD_MIN,
  PACK_KWH,
  SCENARIOS,
  SHORT_PLACE,
  SOC_FLAG,
  SOC_FLOOR,
  SOC_MAX,
  SOC_TARGET,
  TAKEOUT_MIN,
  TUESDAY_NOTE,
  V2_PEAK_KW,
  choiceNode,
  stopPeakKw,
  stopNodeId,
  isPlaceholder,
  legBetween,
  nodeName,
  parseClock,
  sunFor,
  type ChargeStop,
  type ChoiceDayId,
  type DayFlag,
  type DayId,
  type DayPlan,
  type GraphLeg,
  type Letter,
  type PlanInput,
  type ScenarioId,
  type Status,
  type TimeRange,
  type TripPlan,
} from "./model";

interface LegMath {
  stops: number;
  chargeMin: number;
  arriveSoc: number;
  energyKwh: number;
}

interface DayMath {
  id: DayId;
  miles: number;
  driveMinutes: TimeRange;
  chargeStopCount: number;
  enrouteChargeMinutes: number;
  florenceBlockMinutes: number;
  florenceChargeMinutes: number;
  afterWorkStops?: number;
  elapsedMinutes: number;
  departAbs: number;
  requestedDepartAbs: number;
  arriveAbs: number;
  arrivalSoc: number;
  minSoc: number;
  /** Where the day's lowest charge happens, when it's a stop and not the day's end. */
  minSocAt: string | null;
  fieldAbs: number;
  sunrise: number;
  sunset: number;
  dark: boolean;
  lowSoc: boolean;
  overLimit: boolean;
  stops: ChargeStop[];
  topUpMin: number;
  workArrive: DayPlan["workArrive"];
  family: DayPlan["family"];
}

function excelRoundUp(n: number): number {
  if (!Number.isFinite(n)) return n;
  const nearest = Math.round(n);
  if (Math.abs(n - nearest) < 1e-8) return nearest;
  return n > 0 ? Math.ceil(n - 1e-12) : Math.floor(n + 1e-12);
}

function chargeLeg(miles: number, startSoc: number, eff: number, kw: number, rover = false): LegMath {
  const energyKwh = miles / eff;
  const arriveIfNone = startSoc - energyKwh / PACK_KWH;
  let stops = 0;
  // The workbook lets a leg end down to the 10% floor without a stop; Rover holds the 20% buffer.
  if (arriveIfNone < (rover ? SOC_TARGET : SOC_FLOOR)) {
    const raw =
      (energyKwh - (startSoc - SOC_FLOOR) * PACK_KWH - (SOC_MAX - SOC_TARGET) * PACK_KWH) /
        ((SOC_MAX - SOC_FLOOR) * PACK_KWH) +
      1;
    stops = Math.max(1, excelRoundUp(raw));
  }
  const chargeKwh = stops === 0 ? 0 : energyKwh - (startSoc - SOC_TARGET) * PACK_KWH;
  const arriveSoc = stops === 0 ? arriveIfNone : SOC_TARGET;
  const chargeMin = stops === 0 ? 0 : (chargeKwh / kw) * 60 + stops * OVERHEAD_MIN;
  return { stops, chargeMin, arriveSoc, energyKwh };
}

/** Average charging kW for a leg's planned stops, by stall type (ROVER model only). */
function legChargeKw(leg: GraphLeg, scenarioId: ScenarioId, rover: boolean): number {
  const scenario = SCENARIOS[scenarioId];
  if (!rover) return scenario.chargeKw;
  const detail = scenarioId === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base;
  const rates = (detail ?? []).map((stop) => {
    const peak = stopPeakKw(stop);
    return peak != null && peak <= V2_PEAK_KW ? scenario.florenceKw : scenario.chargeKw;
  });
  if (rates.length === 0) return scenario.chargeKw;
  return rates.reduce((sum, kw) => sum + kw, 0) / rates.length;
}

function sketchMiles(leg: GraphLeg, scenario: ScenarioId): number[] {
  const detail = scenario === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base;
  return (detail ?? []).map((stop) => stop.route_mile);
}

function sketchStops(leg: GraphLeg, scenario: ScenarioId): ChargeStop[] {
  const detail = scenario === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base;
  return (detail ?? []).map((stop) => ({ name: stop.name, kind: "enroute" as const, legId: leg.id }));
}

function clockOf(abs: number): number {
  return ((abs % 1440) + 1440) % 1440;
}

function usable(value: number | undefined): number | undefined {
  if (value == null || !Number.isFinite(value) || value <= 0) return undefined;
  return value;
}

/** Likely minutes can be replaced. Best and worst keep the same shape as the workbook window. */
function rangeFor(leg: GraphLeg, minutes: number | undefined): TimeRange {
  const override = usable(minutes);
  if (override == null) return legRange(leg);
  const base = legRange(leg);
  if (base.likely <= 0) return { best: override, likely: override, worst: override };
  const scale = override / base.likely;
  return { best: base.best * scale, likely: override, worst: base.worst * scale };
}

const MEAL_CLOCKS = [7 * 60 + 30, 12 * 60 + 30, 18 * 60];
const placeAnchors = (placesJson as { anchors: Record<string, { field?: unknown[]; sameAs?: string }> }).anchors;
/** A checked dog field at a node (hotel, home, Florence or a Supercharger). */
function fieldAt(nodeId: string | null): boolean {
  if (!nodeId) return false;
  let anchor = placeAnchors[nodeId];
  if (anchor?.sameAs) anchor = placeAnchors[anchor.sameAs];
  return (anchor?.field?.length ?? 0) > 0;
}

/**
 * ROVER: the food run and Nash's throw happen while the truck charges, so a stop only runs long when
 * they take longer than the charge. One adult does the food run while the other takes Nash to the field.
 */
function planFamily(args: {
  departAbs: number;
  driveMinutes: number;
  totalMiles: number;
  originId: string | null;
  sunrise: number;
  sunset: number;
  stops: { mile: number; minutes: number; nodeId: string | null }[];
}): NonNullable<DayPlan["family"]> & { fieldAbs: number; dark: boolean } {
  const { departAbs, stops } = args;
  const arrive: number[] = [];
  let parked = 0;
  for (const stop of stops) {
    arrive.push(departAbs + (args.totalMiles > 0 ? (args.driveMinutes * stop.mile) / args.totalMiles : 0) + parked);
    parked += stop.minutes;
  }
  const end = departAbs + args.driveMinutes + parked;
  const light = (abs: number) => clockOf(abs) >= args.sunrise && clockOf(abs) + FIELD_MIN <= args.sunset;
  // Food: the stop nearest the day's first mealtime.
  const dayStart = departAbs - clockOf(departAbs);
  const meal = MEAL_CLOCKS.flatMap((clock) => [dayStart + clock, dayStart + 1440 + clock])
    .filter((abs) => abs >= departAbs && abs <= end)
    .sort((a, b) => a - b)[0];
  let foodIndex: number | null = null;
  if (meal != null && stops.length > 0) {
    foodIndex = 0;
    stops.forEach((_, i) => {
      if (Math.abs(arrive[i] - meal) < Math.abs(arrive[foodIndex!] - meal)) foodIndex = i;
    });
  }
  // Field: a daylight stop with a checked field wins, sharing the food stop's charge is next best, then
  // the throw before leaving, then any daylight stop near midday.
  const middayAbs = departAbs + (end - departAbs) / 2;
  const options: { index: number | "depart"; abs: number; score: number }[] = [];
  if (light(departAbs - FIELD_MIN)) {
    options.push({ index: "depart", abs: departAbs - FIELD_MIN, score: (fieldAt(args.originId) ? 0 : 1000) + 200 + Math.abs(departAbs - middayAbs) / 60 });
  }
  stops.forEach((stop, i) => {
    if (!light(arrive[i])) return;
    const shared = i === foodIndex ? -500 : 0;
    options.push({ index: i, abs: arrive[i], score: (fieldAt(stop.nodeId) ? 0 : 1000) + shared + Math.abs(arrive[i] - middayAbs) / 60 });
  });
  options.sort((a, b) => a.score - b.score);
  const pick = options[0];
  let fieldIndex: number | "depart" | null = pick ? pick.index : foodIndex;
  if (fieldIndex == null && stops.length > 0) fieldIndex = 0;
  const fieldAbs = pick ? pick.abs : typeof fieldIndex === "number" ? arrive[fieldIndex] : middayAbs;
  // Minutes each stop runs past its charge.
  const extraAt = stops.map((stop, i) => {
    const activity = Math.max(i === foodIndex ? TAKEOUT_MIN : 0, i === fieldIndex ? FIELD_MIN : 0);
    return Math.max(0, activity - stop.minutes);
  });
  const departExtra = fieldIndex === "depart" ? FIELD_MIN : 0;
  const arriveExtra = foodIndex == null ? TAKEOUT_MIN : 0;
  const extraMinutes = extraAt.reduce((a, b) => a + b, 0) + departExtra + arriveExtra;
  return {
    foodIndex,
    fieldIndex,
    stopMinutes: stops.map((stop) => stop.minutes),
    extraAt,
    departExtra,
    arriveExtra,
    extraMinutes,
    fieldAbs,
    dark: !pick,
  };
}

function runDay(args: {
  id: DayId;
  leg1: GraphLeg;
  leg2?: GraphLeg;
  viaName?: string | null;
  startSoc: number;
  scenario: ScenarioId;
  workMinutes: number;
  /** ROVER: absolute minutes of the fixed work window; the block runs from arrival to its end. */
  workWindow?: { start: number; end: number };
  departAbs: number;
  requestedDepartAbs: number;
  sunrise: number;
  sunset: number;
  minutes1?: number;
  minutes2?: number;
  eff1?: number;
  eff2?: number;
  /** The truck's real efficiency over the planning figures (1 keeps them). */
  scale?: number;
  rover?: boolean;
  /** Minutes at the hotel before the road (a morning charge over breakfast), counted in the day. */
  morningMinutes?: number;
  /** On the way home: every charge goes to 60% at the least (Nate, Dec 26 2026). */
  fuller?: boolean;
}): DayMath {
  const scenario = SCENARIOS[args.scenario];
  const k = args.scale ?? 1;
  const rover = args.rover ?? false;
  let first = chargeLeg(args.leg1.miles, args.startSoc, (usable(args.eff1) ?? scenario.eff) * k, legChargeKw(args.leg1, args.scenario, rover), rover);
  let second: LegMath = { stops: 0, chargeMin: 0, arriveSoc: first.arriveSoc, energyKwh: 0 };
  let florenceBlock = 0;
  let florenceCharge = 0;
  let workArrive: number | null = null;
  let afterWorkStops: number | undefined;
  const stops = sketchStops(args.leg1, args.scenario);
  if (args.leg2) {
    const kwh = (SOC_MAX - first.arriveSoc) * PACK_KWH;
    florenceCharge = (kwh / scenario.florenceKw) * 60 + OVERHEAD_MIN;
    if (args.workWindow) {
      workArrive = args.departAbs + rangeFor(args.leg1, args.minutes1).likely + first.chargeMin;
      florenceBlock = Math.max(florenceCharge, args.workWindow.end - workArrive);
    } else {
      florenceBlock = Math.max(args.workMinutes, florenceCharge);
    }
    second = chargeLeg(args.leg2.miles, SOC_MAX, (usable(args.eff2) ?? scenario.eff) * k, legChargeKw(args.leg2, args.scenario, rover), rover);
    stops.push({ name: `${args.viaName} (live work)`, kind: "work", legId: args.leg2.id });
    stops.push(...sketchStops(args.leg2, args.scenario));
  }
  // ROVER: price every stop from the stop-by-stop charge trace, so each stretch arrives at 20% or better
  // and charging above 80% pays its taper.
  let roverLowest: number | null = null;
  let roverLowAt: string | null = null;
  let roverStops: { mile: number; minutes: number; nodeId: string | null; work: boolean }[] = [];
  if (rover) {
    const eff1 = (usable(args.eff1) ?? scenario.eff) * k;
    const eff2 = (usable(args.eff2) ?? scenario.eff) * k;
    const kw1 = legChargeKw(args.leg1, args.scenario, rover);
    const kw2 = args.leg2 ? legChargeKw(args.leg2, args.scenario, rover) : kw1;
    const leg1Miles = args.leg1.miles;
    const total = leg1Miles + (args.leg2?.miles ?? 0);
    const sketch = [
      ...sketchMiles(args.leg1, args.scenario),
      ...(args.leg2 ? sketchMiles(args.leg2, args.scenario).map((m) => leg1Miles + m) : []),
    ];
    const sketchNames = [...sketchStops(args.leg1, args.scenario), ...(args.leg2 ? sketchStops(args.leg2, args.scenario) : [])].map((stop) => stop.name);
    const detailOf = (leg: GraphLeg) => (args.scenario === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base) ?? [];
    const sketchDetail = [...detailOf(args.leg1), ...(args.leg2 ? detailOf(args.leg2) : [])];
    const sketchIds = sketchDetail.map((stop) => stopNodeId(stop));
    const charge = fillStopMiles(sketch, total, first.stops + second.stops).map((mile, i) => ({
      mile,
      kind: "charge" as const,
      minutes: 1,
      name: sketchNames[i] ?? "a charge stop Tesla picks",
      nodeId: sketchIds[i] ?? null,
      minDepart: Math.max((sketchDetail[i]?.charge_to_min as number | undefined) ?? 0, rover && args.fuller ? 0.6 : 0) || undefined,
      floor: sketchDetail[i]?.arrive_floor as number | undefined,
      stayMin: sketchDetail[i]?.stay_min as number | undefined,
    }));
    // Leaving under 100% can put the first sketched stop out of reach; stop where the battery still holds 20%.
    const reach = reachStop({
      startSoc: args.startSoc,
      legs: [{ endMile: leg1Miles, eff: eff1 }, ...(args.leg2 ? [{ endMile: total, eff: eff2 }] : [])],
      totalMiles: total,
      stops: [...charge.map((stop) => ({ mile: stop.mile, kind: "charge" as const, floor: stop.floor })), ...(args.leg2 ? [{ mile: leg1Miles, kind: "work" as const }] : [])],
    });
    if (reach) {
      if (reach.dropIndex != null) charge.splice(reach.dropIndex, 1);
      charge.push({ mile: reach.mile, kind: "charge", minutes: 1, name: "a charge stop Tesla picks", nodeId: null, minDepart: undefined, floor: undefined, stayMin: undefined });
    }
    const all = [...charge, ...(args.leg2 ? [{ mile: leg1Miles, kind: "work" as const, minutes: 0, name: args.viaName ?? "the work stop", nodeId: args.leg1.to }] : [])].sort(
      (a, b) => a.mile - b.mile,
    );
    const legs = [{ endMile: leg1Miles, eff: eff1 }, ...(args.leg2 ? [{ endMile: total, eff: eff2 }] : [])];
    // A hotel whose morning charger is down the road (Elkton to Aberdeen): the night's last charge leaves enough to get
    // there the next morning with the 20% buffer.
    const reachMorning = morningChargerMiles((args.leg2 ?? args.leg1).to);
    if (reachMorning > 1) {
      const last = [...all].reverse().find((stop) => stop.kind === "charge") as { mile: number; minDepart?: number } | undefined;
      if (last) last.minDepart = Math.max(last.minDepart ?? 0, Math.min(0.9, SOC_TARGET + (total - last.mile + reachMorning) / (args.leg2 ? eff2 : eff1) / PACK_KWH));
    }
    const trace = traceSoc({ startSoc: args.startSoc, legs, totalMiles: total, stops: all });
    let before = 0;
    let after = 0;
    all.forEach((stop, i) => {
      const { arrive, depart } = trace.stops[i];
      if (stop.kind === "work") {
        florenceCharge = chargeMinutes(arrive, depart, scenario.florenceKw);
        return;
      }
      const onFirst = !args.leg2 || stop.mile < leg1Miles;
      // A stop Nate planned a set stay for (Sunday's dinner at Florence) takes at least that long.
      const minutes = Math.max(chargeMinutes(arrive, depart, onFirst ? kw1 : kw2), (stop as { stayMin?: number }).stayMin ?? 0);
      if (onFirst) before += minutes;
      else after += minutes;
      roverStops.push({ mile: stop.mile, minutes, nodeId: stop.nodeId, work: false });
    });
    first = { ...first, chargeMin: before, arriveSoc: args.leg2 ? trace.stops[all.findIndex((s) => s.kind === "work")].arrive : trace.end };
    second = { ...second, chargeMin: after, arriveSoc: trace.end };
    roverLowest = trace.lowest;
    roverLowAt = trace.lowestIndex >= 0 ? all[trace.lowestIndex].name : null;
    if (args.leg2) {
      if (args.workWindow) {
        // ROVER: the truck parks for the window whatever the battery says. It charges with the time that gives,
        // then the stops after it are planned from the charge it leaves with.
        workArrive = args.departAbs + rangeFor(args.leg1, args.minutes1).likely + first.chargeMin;
        florenceBlock = Math.max(MIN_PARK_MIN, args.workWindow.end - workArrive);
        const workIndex = all.findIndex((stop) => stop.kind === "work");
        const arriveW = trace.stops[workIndex].arrive;
        const departW = chargeAfter(arriveW, florenceBlock, scenario.florenceKw);
        florenceCharge = chargeMinutes(arriveW, departW, scenario.florenceKw);
        const post = planAfterWork({
          departSoc: departW,
          miles: args.leg2.miles,
          eff: eff2,
          kw: kw2,
          chargers: corridorMiles(args.leg2.from, args.leg2.miles),
        });
        roverStops = roverStops.filter((stop) => stop.mile < leg1Miles - 0.01);
        roverStops.push(...post.stops.map((stop) => ({ mile: leg1Miles + stop.mile, minutes: stop.minutes, nodeId: stop.id, work: false })));
        second = { ...second, stops: post.stops.length, chargeMin: post.chargeMinutes, arriveSoc: post.endSoc };
        afterWorkStops = post.stops.length;
        let preLow = Infinity;
        let preAt: string | null = null;
        for (let i = 0; i <= workIndex; i += 1) {
          if (trace.stops[i].arrive < preLow) {
            preLow = trace.stops[i].arrive;
            preAt = all[i].name;
          }
        }
        roverLowest = Math.min(preLow, post.lowest);
        roverLowAt = preLow <= post.lowest ? preAt : post.lowest === post.endSoc ? null : `a charge stop after ${args.viaName ?? "the work stop"}`;
      } else {
        florenceBlock = Math.max(args.workMinutes, florenceCharge);
      }
      const workAt = all.findIndex((stop) => stop.kind === "work");
      roverStops.splice(
        all.slice(0, workAt).filter((stop) => stop.kind !== "work").length,
        0,
        { mile: leg1Miles, minutes: florenceBlock, nodeId: args.leg1.to, work: true },
      );
    }
  }
  const driveMinutes = args.leg2
    ? addRanges(rangeFor(args.leg1, args.minutes1), rangeFor(args.leg2, args.minutes2))
    : rangeFor(args.leg1, args.minutes1);
  const miles = args.leg1.miles + (args.leg2?.miles ?? 0);
  const enrouteChargeMinutes = first.chargeMin + second.chargeMin;
  const chargeStopCount = first.stops + second.stops + (args.leg2 ? 1 : 0);
  // With a fixed work window, the food run and the throw happen while the truck sits through it.
  // ROVER: they ride along with the charge, so only the minutes past the charge count.
  const family =
    rover && !args.workWindow
      ? planFamily({
          departAbs: args.departAbs,
          driveMinutes: driveMinutes.likely,
          totalMiles: args.leg1.miles + (args.leg2?.miles ?? 0),
          originId: args.leg1.from,
          sunrise: args.sunrise,
          sunset: args.sunset,
          stops: roverStops,
        })
      : null;
  const familyMinutes = args.workWindow ? 0 : family ? family.extraMinutes : TAKEOUT_MIN + FIELD_MIN;
  const elapsedMinutes = driveMinutes.likely + enrouteChargeMinutes + florenceBlock + familyMinutes + (args.morningMinutes ?? 0);
  const arriveAbs = args.departAbs + elapsedMinutes;
  const arrivalSoc = args.leg2 ? second.arriveSoc : first.arriveSoc;
  const minSoc = roverLowest ?? (args.leg2 ? Math.min(first.arriveSoc, second.arriveSoc) : first.arriveSoc);
  const fieldAbs = family ? family.fieldAbs : args.departAbs + (elapsedMinutes - FIELD_MIN) / 2;
  const fieldClock = clockOf(fieldAbs);
  const dark = family ? family.dark : fieldClock + FIELD_MIN > args.sunset || fieldClock < args.sunrise;
  const lowSoc = minSoc < SOC_FLAG - 0.0001;
  const overLimit = driveMinutes.likely / 60 > LIMIT_HOURS;
  const topUpMin = lowSoc ? ((SOC_TARGET - minSoc) * PACK_KWH) / scenario.chargeKw * 60 + OVERHEAD_MIN : 0;
  return {
    id: args.id,
    miles,
    driveMinutes,
    chargeStopCount,
    enrouteChargeMinutes,
    florenceBlockMinutes: florenceBlock,
    florenceChargeMinutes: args.leg2 ? florenceCharge : 0,
    afterWorkStops,
    elapsedMinutes,
    departAbs: args.departAbs,
    requestedDepartAbs: args.requestedDepartAbs,
    arriveAbs,
    arrivalSoc,
    minSoc,
    minSocAt: roverLowAt,
    fieldAbs,
    sunrise: args.sunrise,
    sunset: args.sunset,
    dark,
    lowSoc,
    overLimit,
    stops,
    topUpMin,
    family: family
      ? {
          foodIndex: family.foodIndex,
          fieldIndex: family.fieldIndex,
          stopMinutes: family.stopMinutes,
          extraAt: family.extraAt,
          departExtra: family.departExtra,
          arriveExtra: family.arriveExtra,
          extraMinutes: family.extraMinutes,
        }
      : null,
    workArrive:
      workArrive == null
        ? null
        : {
            abs: workArrive,
            driveMinutes: rangeFor(args.leg1, args.minutes1).likely,
            chargeMinutes: first.chargeMin,
            windowStart: args.workWindow?.start ?? null,
            windowEnd: args.workWindow?.end ?? null,
          },
  };
}

/**
 * Minutes before the road on a morning planned at the hotel (Sunday from Aberdeen): the drive to the Supercharger,
 * the charge over breakfast from last night's arrival, and the stop on the way out. Rover's schedule shows the same
 * morning stop by stop. Zero for any other hotel.
 */
export function morningMinutes(hotelId: string, fromSoc: number, departAbs: number, scenarioId: ScenarioId, scale = 1): number {
  type Morning = { charger: string; chargerMile?: number; toChargerMin: number; toSoc: number; errand?: { opens: string; minutes: number; driveMin: number; rejoinMin: number } };
  const nodes = (graphJson as unknown as { nodes: { id: string; type?: string; kw?: number; morning?: Morning }[] }).nodes;
  const hotel = nodes.find((n) => n.id === hotelId);
  const morning = hotel?.type === "hotel" ? hotel.morning : undefined;
  if (!morning || fromSoc >= morning.toSoc - 0.005) return 0;
  const charger = nodes.find((n) => n.id === morning.charger);
  if (!charger) return 0;
  const sc = SCENARIOS[scenarioId];
  const rate = (charger.kw ?? V2_PEAK_KW) <= V2_PEAK_KW ? sc.florenceKw : sc.chargeKw;
  const atCharger = fromSoc - (morning.chargerMile ?? 0) / (sc.eff * scale) / PACK_KWH;
  let done = departAbs + morning.toChargerMin + chargeMinutes(atCharger, morning.toSoc, rate);
  if (morning.errand) {
    const opens = departAbs - clockOf(departAbs) + parseClock(morning.errand.opens);
    done = Math.max(done + morning.errand.driveMin, opens) + morning.errand.minutes + morning.errand.rejoinMin;
  }
  // The road from the hotel past the charger was already counted.
  return done - departAbs - morning.toChargerMin;
}

/** Miles from a hotel to its morning charger, when the hotel has a morning planned (0 when not). */
export function morningChargerMiles(hotelId: string): number {
  const nodes = (graphJson as unknown as { nodes: { id: string; type?: string; morning?: { chargerMile?: number } }[] }).nodes;
  const hotel = nodes.find((n) => n.id === hotelId);
  return hotel?.type === "hotel" ? hotel.morning?.chargerMile ?? 0 : 0;
}

function morningToSoc(hotelId: string): number {
  const nodes = (graphJson as unknown as { nodes: { id: string; morning?: { toSoc: number } }[] }).nodes;
  return nodes.find((n) => n.id === hotelId)?.morning?.toSoc ?? 1;
}

function scheduledAbs(id: DayId, departures: PlanInput["departures"], scenario: ScenarioId): number {
  const meta = DAY_META[id];
  const delay = meta.delay ? SCENARIOS[scenario].delayMin : 0;
  return meta.index * 1440 + parseClock(departures[id]) + delay;
}

interface BuiltDays {
  math: Record<DayId, DayMath>;
  friLock: boolean;
  friHard: boolean;
  tueRule: boolean;
  homeAfterDark: boolean;
  restHours: number | null;
}

function buildMath(input: PlanInput): BuiltDays {
  const wedNode = choiceNode("WED", input.selections.WED, input.model);
  const thuNode = choiceNode("THU", input.selections.THU, input.model);
  const monNode = choiceNode("MON", input.selections.MON, input.model);
  const tueNode = choiceNode("TUE", input.selections.TUE, input.model);

  const rover = input.model === "ROVER";
  const leg = (from: string, to: string, route: "I95" | "BYPASS" = "I95") => legBetween(from, to, route, rover);
  const tuned = (leg: GraphLeg, leg2?: GraphLeg) =>
    leg2
      ? {
          minutes1: input.legMinutes?.[leg.id],
          minutes2: input.legMinutes?.[leg2.id],
          eff1: input.legEfficiency?.[leg.id],
          eff2: input.legEfficiency?.[leg2.id],
          scale: effScale(input),
          rover,
        }
      : { minutes1: input.legMinutes?.[leg.id], eff1: input.legEfficiency?.[leg.id], scale: effScale(input), rover };

  const wedReq = scheduledAbs("WED", input.departures, dayScenario(input, "WED"));
  const wedSun = sunFor("ORIGIN", wedNode);
  const wedLeg = leg("ORIGIN", wedNode);
  const wed = runDay({
    id: "WED",
    leg1: wedLeg,
    startSoc: startSocFor(input, "WED"),
    scenario: dayScenario(input, "WED"),
    workMinutes: input.florenceMinutes,
    departAbs: wedReq,
    requestedDepartAbs: wedReq,
    ...wedSun,
    ...tuned(wedLeg),
  });

  const thuReq = scheduledAbs("THU", input.departures, dayScenario(input, "THU"));
  const thuDepart = Math.max(thuReq, wed.arriveAbs + MIN_REST_MIN);
  const thuSun = sunFor(wedNode, thuNode, "FLORENCE");
  const thuLeg1 = leg(wedNode, "FLORENCE");
  const thuLeg2 = leg("FLORENCE", thuNode);
  const thu = runDay({
    id: "THU",
    leg1: thuLeg1,
    leg2: thuLeg2,
    viaName: nodeName("FLORENCE"),
    startSoc: startSocFor(input, "THU"),
    scenario: dayScenario(input, "THU"),
    workMinutes: input.florenceMinutes,
    departAbs: thuDepart,
    requestedDepartAbs: thuReq,
    workWindow:
      rover && input.workWindow
        ? {
            start: DAY_META.THU.index * 1440 + parseClock(input.workWindow.start),
            end: DAY_META.THU.index * 1440 + parseClock(input.workWindow.end),
          }
        : undefined,
    ...thuSun,
    ...tuned(thuLeg1, thuLeg2),
  });

  const friReq = scheduledAbs("FRI", input.departures, dayScenario(input, "FRI"));
  const friSun = sunFor(thuNode, "DEST");
  const route = input.route ?? "I95";
  const friLeg = leg(thuNode, "DEST", route);
  const fri = runDay({
    id: "FRI",
    leg1: friLeg,
    startSoc: startSocFor(input, "FRI"),
    scenario: dayScenario(input, "FRI"),
    workMinutes: input.florenceMinutes,
    departAbs: friReq,
    requestedDepartAbs: friReq,
    ...friSun,
    ...tuned(friLeg),
  });

  const monReq = scheduledAbs("MON", input.departures, dayScenario(input, "MON"));
  const monSun = sunFor("DEST", monNode);
  const monLeg = leg("DEST", monNode, route);
  const mon = runDay({
    id: "MON",
    fuller: true,
    leg1: monLeg,
    startSoc: startSocFor(input, "MON"),
    scenario: dayScenario(input, "MON"),
    workMinutes: input.florenceMinutes,
    departAbs: monReq,
    requestedDepartAbs: monReq,
    ...monSun,
    ...tuned(monLeg),
  });

  const tueReq = scheduledAbs("TUE", input.departures, dayScenario(input, "TUE"));
  const tueSun = sunFor(monNode, tueNode);
  const tueLeg = leg(monNode, tueNode);
  // A morning charge at the hotel leaves at its own level, not the overnight one.
  const tueMorning = input.model === "ROVER" && input.startSocByDay?.TUE == null ? morningMinutes(monNode, mon.arrivalSoc, tueReq, dayScenario(input, "TUE"), effScale(input)) : 0;
  const tue = runDay({
    id: "TUE",
    fuller: true,
    leg1: tueLeg,
    startSoc: tueMorning > 0 ? morningToSoc(monNode) : startSocFor(input, "TUE"),
    scenario: dayScenario(input, "TUE"),
    workMinutes: input.florenceMinutes,
    departAbs: tueReq,
    requestedDepartAbs: tueReq,
    ...tueSun,
    ...tuned(tueLeg),
    morningMinutes: tueMorning,
  });

  const homeReq = scheduledAbs("WEDR", input.departures, dayScenario(input, "WEDR"));
  const homeSun = sunFor(tueNode, "ORIGIN");
  const homeLeg = leg(tueNode, "ORIGIN");
  const home = runDay({
    id: "WEDR",
    fuller: true,
    leg1: homeLeg,
    startSoc: startSocFor(input, "WEDR"),
    scenario: dayScenario(input, "WEDR"),
    workMinutes: input.florenceMinutes,
    departAbs: homeReq,
    requestedDepartAbs: homeReq,
    ...homeSun,
    ...tuned(homeLeg),
  });

  const restMin = fri.departAbs - thu.arriveAbs;
  const friClock = clockOf(fri.arriveAbs);
  const friLock = restMin < MIN_REST_MIN - 0.01 || friClock > FRI_SOFT_MIN;
  const friHard = friClock > FRI_HARD_MIN;
  const homeAfterDark = clockOf(home.arriveAbs) > home.sunset;

  // The workbook checks Tuesday options at baseline, 7:00 AM, from the Thursday hotel.
  // Rover's Thursday hotels have no Tuesday legs, so it checks from the Monday hotel instead.
  const returnFrom = rover ? monNode : thuNode;
  let legalTuesday = 0;
  for (const letter of ["A", "B", "C"] as const) {
    const dest = choiceNode("TUE", letter, input.model);
    const check = runDay({
      id: "TUE",
      leg1: leg(returnFrom, dest),
      startSoc: startSocFor(input, "TUE"),
      scenario: "BASE",
      workMinutes: input.florenceMinutes,
      departAbs: DAY_META.TUE.index * 1440 + 7 * 60,
      requestedDepartAbs: DAY_META.TUE.index * 1440 + 7 * 60,
      ...sunFor(returnFrom, dest),
    });
    if (!check.overLimit) legalTuesday += 1;
  }

  return {
    math: { WED: wed, THU: thu, FRI: fri, MON: mon, TUE: tue, WEDR: home },
    friLock,
    friHard,
    tueRule: legalTuesday === 0,
    homeAfterDark,
    restHours: restMin / 60,
  };
}

function limitTail(id: DayId, florenceMinutes: number): string {
  switch (id) {
    case "WED":
      return "arrive after Brody's bedtime and the Thursday start slips; pick a shorter option.";
    case "THU":
      return `the second hotel is too far; add a night (reach Bethany Sat Dec 19) or pick a closer hotel for tonight (the ${Math.round(florenceMinutes)}-min Santee stop for LIVE stays put).`;
    case "FRI":
      return "Bethany arrival is late and in the dark; add a Friday night stop and arrive Saturday.";
    case "MON":
      return "too far for the first night; use Colonial Heights or add a night.";
    case "TUE":
      return "no push-home allowed, so shorten with a closer Tuesday hotel or accept an extra night.";
    case "WEDR":
      return "not a second-hotel night, so it fails the limit; pick a closer Tuesday hotel (Pooler or North Jacksonville).";
  }
}

function rangePhrase(day: DayMath): string {
  const hours = {
    best: day.driveMinutes.best / 60,
    likely: day.driveMinutes.likely / 60,
    worst: day.driveMinutes.worst / 60,
  };
  return `best ${formatHours(hours.best)}, worst ${formatHours(hours.worst)}`;
}

function flagsFor(built: BuiltDays, input: PlanInput): DayFlag[] {
  const flags: DayFlag[] = [];
  const push = (flag: DayFlag) => flags.push(flag);

  for (const id of DAY_ORDER) {
    const day = built.math[id];
    const likely = day.driveMinutes.likely / 60;
    const worst = day.driveMinutes.worst / 60;
    if (day.overLimit) {
      push({
        id: `${id}-limit`,
        ruleId: "SOFT_LIMIT_8_5H",
        dayId: id,
        severity: "fail",
        sheet: true,
        title: `${weekdayName(id)} over 8.5 hours`,
        consequence: `${weekdayName(id)} hits ${formatHours(likely)} hours of driving (${rangePhrase(day)}): ${limitTail(id, day.florenceBlockMinutes > 0 ? day.florenceBlockMinutes : input.florenceMinutes)}`,
      });
    } else if (likely >= NEAR_HOURS || (worst > LIMIT_HOURS && likely >= NEAR_HOURS)) {
      push({
        id: `${id}-near`,
        ruleId: "SOFT_LIMIT_8_5H",
        dayId: id,
        severity: "warn",
        sheet: false,
        title: `${weekdayName(id)} close to 8.5 hours`,
        consequence: `${weekdayName(id)} is close to the 8.5-hour driving limit at ${formatHours(likely)} hours (${rangePhrase(day)}): a slow stretch uses up the slack.`,
      });
    }
    if (day.dark) {
      push({
        id: `${id}-dark`,
        ruleId: "DAYLIGHT_FIELDS",
        dayId: id,
        severity: "warn",
        sheet: true,
        title: "Dog stop after dark",
        consequence: `Field stop falls at ${formatClock(day.fieldAbs)} (daylight is gone or has not started): Nash gets no field today; walk him at home before leaving or use leashed walks at a lit lot.`,
      });
    }
    if (day.lowSoc) {
      push({
        id: `${id}-soc`,
        ruleId: "SOC_FLOOR",
        dayId: id,
        severity: day.minSoc < SOC_FLOOR ? "fail" : "warn",
        sheet: true,
        title: day.minSocAt ? "Dips under 20%" : "Arrival under 20%",
        consequence: day.minSocAt
          ? `Reaches ${day.minSocAt.replace(/^Supercharger\s+/, "")} at ${formatPercent(day.minSoc)}: no buffer if that charger is full or slow. Leave with more charge, or stop earlier.`
          : `Arrives at ${formatPercent(day.minSoc)}: no buffer for a full or slow charger; add a ~${Math.round(day.topUpMin)}-min top-up stop or accept the risk.`,
      });
    }
  }

  const work = built.math.THU.workArrive;
  if (work && work.windowStart != null) {
    // In place SETUP_MIN before LIVE starts: Wi-Fi up and laptop open.
    const setUpBy = work.windowStart - SETUP_MIN;
    const early = setUpBy - work.abs;
    const when = `set-up time of ${formatClock(setUpBy)} (LIVE at ${formatClock(work.windowStart)})`;
    if (early < 0) {
      push({
        id: "THU-live-late",
        ruleId: "LIVE_WINDOW",
        dayId: "THU",
        severity: "fail",
        sheet: false,
        title: "Late for LIVE",
        consequence: `Santee arrival is ${formatClock(work.abs)}, ${Math.round(-early)} min after your ${when}. Leave earlier, or take the first part of LIVE from the passenger seat.`,
      });
    } else if (early < 10) {
      push({
        id: "THU-live-tight",
        ruleId: "LIVE_WINDOW",
        dayId: "THU",
        severity: "warn",
        sheet: false,
        title: "Tight for LIVE",
        consequence: `Santee arrival is ${formatClock(work.abs)}, only ${Math.round(early)} min before your ${when}. A slow stretch makes you late.`,
      });
    } else if (early > 60) {
      push({
        id: "THU-live-early",
        ruleId: "LIVE_WINDOW",
        dayId: "THU",
        severity: "info",
        sheet: false,
        title: "Early for LIVE",
        consequence: `Santee arrival is ${formatClock(work.abs)}, ${Math.round(early)} min before your ${when}. You could leave the hotel later.`,
      });
    }
  }

  if (built.friLock) {
    const fri = built.math.FRI;
    const sentences: string[] = [];
    if ((fri.departAbs - built.math.THU.arriveAbs) < MIN_REST_MIN - 0.01) {
      sentences.push(
        `Only ${(built.restHours ?? 0).toFixed(1)} h between Thursday arrival and the 6:30 AM lock: the early start breaks (sleep and the baby) and Friday arrival slips.`,
      );
    }
    if (clockOf(fri.arriveAbs) > FRI_SOFT_MIN) {
      const hard = clockOf(fri.arriveAbs) > FRI_HARD_MIN ? " (after 7 PM the Friday lock has failed)" : "";
      sentences.push(
        `Arrives Bethany ${formatClock(fri.arriveAbs)} vs the 5:00 PM target: the last stretch is in the dark through NY/CT traffic${hard}.`,
      );
    }
    push({
      id: "FRI-lock",
      ruleId: "FRIDAY_EARLY_LOCK",
      dayId: "FRI",
      severity: built.friHard ? "fail" : "warn",
      sheet: true,
      title: built.friHard ? "Friday lock failed" : "Friday lock at risk",
      consequence: sentences.join(" "),
    });
  }

  if (built.tueRule) {
    push({
      id: "THU-tue-rule",
      ruleId: "TUESDAY_SECOND_HOTEL",
      dayId: "THU",
      severity: "warn",
      sheet: true,
      title: "Tuesday hotel rule",
      consequence:
        "No second-hotel option stays within 8.5 h of driving on the return Tuesday from this property: Tuesday needs an extra night.",
    });
  }

  if (built.homeAfterDark) {
    const home = built.math.WEDR;
    push({
      id: "WEDR-dark-home",
      ruleId: "HOME_AFTER_DARK",
      dayId: "WEDR",
      severity: "warn",
      sheet: true,
      title: "Home after dark",
      consequence: `Arrival ${formatClock(home.arriveAbs)} is after sunset (about ${formatClock(home.sunset)}).`,
    });
  }

  return flags;
}

function sheetTokens(built: BuiltDays): { north: string; ret: string } {
  const north: string[] = [];
  const { WED: wed, THU: thu, FRI: fri, MON: mon, TUE: tue, WEDR: home } = built.math;
  if (wed.overLimit) north.push("8.5h:Wed");
  if (thu.overLimit) north.push("8.5h:Thu");
  if (fri.overLimit) north.push("8.5h:Fri");
  if (wed.dark) north.push("Dark:Wed");
  if (thu.dark) north.push("Dark:Thu");
  if (fri.dark) north.push("Dark:Fri");
  if (wed.lowSoc) north.push("<20%:Wed");
  if (thu.lowSoc) north.push("<20%:Thu");
  if (fri.lowSoc) north.push("<20%:Fri");
  if (built.friLock) north.push("FriLock");
  if (built.tueRule) north.push("TueRule");

  const ret: string[] = [];
  if (mon.overLimit) ret.push("8.5h:Mon");
  if (tue.overLimit) ret.push("8.5h:Tue/TueRule");
  if (home.overLimit) ret.push("8.5h:Wed");
  if (mon.dark) ret.push("Dark:Mon");
  if (tue.dark) ret.push("Dark:Tue");
  if (tue.lowSoc) ret.push("<20%:Tue");
  if (home.lowSoc) ret.push("<20%:Wed");
  if (built.homeAfterDark) ret.push("HomeAfterDark");
  return { north: north.join(" "), ret: ret.join(" ") };
}

function rollup(fail: boolean, flags: string): Status {
  if (fail) return "FAIL";
  if (flags.length > 0) return "WARN";
  return "PASS";
}

function endpointNames(id: DayId, input: PlanInput): { fromName: string; toName: string; viaName: string | null; letter: Letter | null; placeholder: boolean } {
  const wed = choiceNode("WED", input.selections.WED, input.model);
  const thu = choiceNode("THU", input.selections.THU, input.model);
  const mon = choiceNode("MON", input.selections.MON, input.model);
  const tue = choiceNode("TUE", input.selections.TUE, input.model);
  switch (id) {
    case "WED":
      return { fromName: nodeName("ORIGIN"), toName: nodeName(wed), viaName: null, letter: input.selections.WED, placeholder: isPlaceholder(wed) };
    case "THU":
      return { fromName: nodeName(wed), toName: nodeName(thu), viaName: nodeName("FLORENCE"), letter: input.selections.THU, placeholder: false };
    case "FRI":
      return { fromName: nodeName(thu), toName: nodeName("DEST"), viaName: null, letter: null, placeholder: false };
    case "MON":
      return { fromName: nodeName("DEST"), toName: nodeName(mon), viaName: null, letter: input.selections.MON, placeholder: false };
    case "TUE":
      return { fromName: nodeName(mon), toName: nodeName(tue), viaName: null, letter: input.selections.TUE, placeholder: false };
    case "WEDR":
      return { fromName: nodeName(tue), toName: nodeName("ORIGIN"), viaName: null, letter: null, placeholder: false };
  }
}

function toPlan(input: PlanInput, built: BuiltDays, flags: DayFlag[]): TripPlan {
  const byDay = new Map<DayId, DayFlag[]>();
  for (const flag of flags) {
    const list = byDay.get(flag.dayId) ?? [];
    list.push(flag);
    byDay.set(flag.dayId, list);
  }
  const days: DayPlan[] = DAY_ORDER.map((id) => {
    const math = built.math[id];
    const meta = DAY_META[id];
    const ends = endpointNames(id, input);
    const driveHours: TimeRange = {
      best: math.driveMinutes.best / 60,
      likely: math.driveMinutes.likely / 60,
      worst: math.driveMinutes.worst / 60,
    };
    const shift = (minutes: number) => math.arriveAbs + (minutes - math.driveMinutes.likely);
    let note: string | null = null;
    if (id === "FRI") note = (input.route ?? "I95") === "BYPASS" ? BYPASS_NOTE : I95_NOTE;
    if (id === "TUE") note = TUESDAY_NOTE;
    return {
      id,
      date: meta.date,
      weekday: meta.weekday,
      shortLabel: meta.shortLabel,
      optionLetter: ends.letter,
      fromName: ends.fromName,
      toName: ends.toName,
      viaName: ends.viaName,
      placeholder: ends.placeholder,
      miles: math.miles,
      driveMinutes: math.driveMinutes,
      driveHours,
      chargeStopCount: math.chargeStopCount,
      enrouteChargeMinutes: math.enrouteChargeMinutes,
      florenceBlockMinutes: math.florenceBlockMinutes,
      florenceChargeMinutes: math.florenceChargeMinutes,
      afterWorkStops: math.afterWorkStops,
      elapsedMinutes: math.elapsedMinutes,
      departAbs: math.departAbs,
      requestedDepartAbs: math.requestedDepartAbs,
      pushedByRest: math.departAbs - math.requestedDepartAbs > 0.5,
      arriveAbs: {
        best: shift(math.driveMinutes.best),
        likely: math.arriveAbs,
        worst: shift(math.driveMinutes.worst),
      },
      arrivalSoc: math.arrivalSoc,
      minSoc: math.minSoc,
      minSocAt: math.minSocAt,
      fieldAbs: math.fieldAbs,
      sunrise: math.sunrise,
      sunset: math.sunset,
      restHoursBefore: id === "FRI" ? built.restHours : null,
      workArrive: math.workArrive,
      family: math.family,
      stops: math.stops,
      flags: byDay.get(id) ?? [],
      note,
    };
  });

  const tokens = sheetTokens(built);
  const northFail =
    built.math.WED.overLimit || built.math.THU.overLimit || built.math.FRI.overLimit || built.friHard;
  const returnFail = built.math.MON.overLimit || built.math.TUE.overLimit || built.math.WEDR.overLimit;
  return {
    input,
    days,
    flags,
    northboundStatus: rollup(northFail, tokens.north),
    returnStatus: rollup(returnFail, tokens.ret),
    northboundFlagsShort: tokens.north,
    returnFlagsShort: tokens.ret,
  };
}

/** Pure planner. No network, no clock, no UI. */
export function planTrip(input: PlanInput): TripPlan {
  const built = buildMath(input);
  return toPlan(input, built, flagsFor(built, input));
}

export function dayById(plan: TripPlan, id: DayId): DayPlan {
  const day = plan.days.find((item) => item.id === id);
  if (!day) throw new Error(`Missing day ${id}`);
  return day;
}

export function withChoice(input: PlanInput, day: ChoiceDayId, letter: Letter): PlanInput {
  return { ...input, selections: { ...input.selections, [day]: letter } };
}

export function describeDelta(current: TripPlan, alt: TripPlan, dayId: DayId): string {
  const before = dayById(current, dayId);
  const after = dayById(alt, dayId);
  const parts = [
    formatSignedMiles(after.miles - before.miles),
    formatSignedMinutes(after.driveMinutes.likely - before.driveMinutes.likely),
  ];
  const start = DAY_ORDER.indexOf(dayId);
  for (const id of DAY_ORDER.slice(start)) {
    const a = dayById(current, id);
    const b = dayById(alt, id);
    const hoursChanged = Math.abs(b.driveHours.likely - a.driveHours.likely) >= 0.05;
    const failFlip = (a.driveHours.likely > LIMIT_HOURS) !== (b.driveHours.likely > LIMIT_HOURS);
    if (hoursChanged || failFlip) {
      parts.push(`${weekdayName(id)} becomes ${formatHours(b.driveHours.likely)} hours`);
    }
  }
  return parts.join(", ");
}

export function dayTone(day: DayPlan): "ok" | "warn" | "fail" {
  if (day.flags.some((flag) => flag.severity === "fail")) return "fail";
  if (day.flags.some((flag) => flag.severity === "warn")) return "warn";
  return "ok";
}
