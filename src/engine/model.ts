import graphJson from "../data/trip-graph.json";
import daylightJson from "../data/daylight.json";
import bypassJson from "../data/bypass-legs.json";
import fixesJson from "../data/leg-fixes.json";

export type Letter = "A" | "B" | "C";
export type DayId = "WED" | "THU" | "FRI" | "MON" | "TUE" | "WEDR";
export type ChoiceDayId = "WED" | "THU" | "MON" | "TUE";
export type ScenarioId = "BASE" | "COLD" | "DELAY";
export type Status = "PASS" | "WARN" | "FAIL";
export type Severity = "fail" | "warn" | "info";
/** I95 runs through the Bronx (the workbook route). BYPASS crosses the Tappan Zee on I-287. */
export type RouteId = "I95" | "BYPASS";

export interface TimeRange {
  best: number;
  likely: number;
  worst: number;
}

export interface ExtraStop {
  id: string;
  dayId: DayId;
  /** Miles from the day's start. */
  mile: number;
  minutes: number;
  /** True when the truck was plugged in for the stop. */
  charging: boolean;
  label: string;
}

export interface PlanInput {
  selections: Record<ChoiceDayId, Letter>;
  /** Local departure, 24-hour "HH:MM", Eastern. */
  departures: Record<DayId, string>;
  /** State of charge leaving home Wednesday, 0–1. */
  startSocWednesday: number;
  /** State of charge leaving a hotel on later mornings, 0–1. */
  morningSoc: number;
  /**
   * The truck's own charge as a day's starting charge, 0–1, when Rover has it: read before that day's start,
   * or carried back to the start from a reading on the road. Rover sets it from the truck link; it is never saved.
   */
  startSocByDay?: Partial<Record<DayId, number>>;
  /**
   * Miles per kWh the truck has actually driven, over the planning figure, from the truck link's readings.
   * 1 or omitted keeps the planning figures. Rover sets it; it is never saved.
   */
  efficiencyScale?: number;
  /**
   * The truck's live charge at a mile on a day already past a charge: everything ahead of the truck is traced again
   * from it. Rover sets it from the truck link; it is never saved. The engine ignores it; the day's schedule uses it.
   */
  liveAnchor?: { dayId: DayId; mile: number; soc: number };
  /**
   * Stops Nate adds on the road that the plan didn't have (tires, a detour), from the "Add a stop" button. The engine
   * ignores them; the day's schedule puts them in, moves the times after them, and counts any charge picked up there.
   */
  extraStops?: ExtraStop[];
  /** A long midday break by day, minutes (Sunday's 90-minute lunch and walk). Rover puts it at the charge stop nearest the day's halfway point. */
  halftime?: Partial<Record<DayId, number>>;
  scenario: ScenarioId;
  /**
   * Days planned with the cold-weather numbers when the scenario is BASE. Omitted means
   * COLD_DAYS_DEFAULT: Friday and Monday, the two days that run north of Virginia in late December.
   */
  coldDays?: DayId[];
  /** Thursday live work block at Florence, minutes. */
  florenceMinutes: number;
  /**
   * Live likely drive minutes by leg id (`FROM>TO`).
   * Omitted legs keep the workbook planning minutes.
   */
  legMinutes?: Record<string, number>;
  /**
   * Live miles per kWh by leg id. Omitted legs keep the scenario efficiency.
   * Charge rate stays on the scenario.
   */
  legEfficiency?: Record<string, number>;
  /**
   * Route between Virginia/North Carolina and Bethany on Friday and Monday.
   * Omitted means I95, which is what the stress-test workbook scores.
   */
  route?: RouteId;
  /**
   * WORKBOOK (or omitted) keeps the stress-test formulas exactly.
   * ROVER charges by stall type: older V2 sites (150 kW peak) charge at the
   * workbook's Florence V2 rate, V3 and V4 sites at the general rate.
   */
  model?: "WORKBOOK" | "ROVER";
  /**
   * ROVER only: the fixed Thursday work window at Florence, 24-hour "HH:MM" Eastern.
   * The truck stays parked from arrival until `end`, charging inside the block, and the
   * food run and Nash's throw happen during it. Arriving after `start` is a failure.
   */
  workWindow?: { start: string; end: string };
}

export interface ChargeStop {
  name: string;
  kind: "enroute" | "work";
  legId: string;
}

export interface DayFlag {
  id: string;
  ruleId: string;
  dayId: DayId;
  severity: Severity;
  /** Counted by the stress-test PASS / WARN / FAIL rollup. */
  sheet: boolean;
  title: string;
  consequence: string;
}

export interface DayPlan {
  id: DayId;
  date: string;
  weekday: string;
  shortLabel: string;
  optionLetter: Letter | null;
  fromName: string;
  toName: string;
  viaName: string | null;
  placeholder: boolean;
  miles: number;
  driveMinutes: TimeRange;
  driveHours: TimeRange;
  chargeStopCount: number;
  enrouteChargeMinutes: number;
  florenceBlockMinutes: number;
  florenceChargeMinutes: number;
  /** ROVER, fixed work window: charge stops planned after the work stop. */
  afterWorkStops?: number;
  elapsedMinutes: number;
  departAbs: number;
  requestedDepartAbs: number;
  pushedByRest: boolean;
  arriveAbs: TimeRange;
  arrivalSoc: number;
  minSoc: number;
  /** Where the lowest charge happens, when it is a stop and not the day's end. */
  minSocAt: string | null;
  fieldAbs: number;
  sunrise: number;
  sunset: number;
  restHoursBefore: number | null;
  /** Thursday only: likely arrival at the Florence work stop, and the drive and charge minutes before it. */
  workArrive: { abs: number; driveMinutes: number; chargeMinutes: number; windowStart: number | null; windowEnd: number | null } | null;
  /**
   * ROVER without a fixed work window: where the food run and Nash's throw happen, both while the truck
   * charges. Indexes count the day's middle stops (charge stops and the work stop) in mile order;
   * "depart" means the throw happens before leaving. extraAt is how far each stop runs past its charge.
   */
  family: {
    foodIndex: number | null;
    fieldIndex: number | "depart" | null;
    stopMinutes: number[];
    extraAt: number[];
    departExtra: number;
    arriveExtra: number;
    extraMinutes: number;
  } | null;
  stops: ChargeStop[];
  flags: DayFlag[];
  note: string | null;
}

export interface TripPlan {
  input: PlanInput;
  days: DayPlan[];
  flags: DayFlag[];
  northboundStatus: Status;
  returnStatus: Status;
  northboundFlagsShort: string;
  returnFlagsShort: string;
}

interface GraphStop {
  supercharge_info_id?: number;
  name: string;
  route_mile: number;
  arrive_soc: number;
  charge_to_soc: number;
  /** Nate's own charge level at this stop (Saturday's North Brunswick stop to 80%). */
  charge_to_min?: number;
  /** The lowest arrival Nate takes at this stop when it's the truck's own plan (Carneys Point at 9%); else the 20% buffer. */
  arrive_floor?: number;
  /** Nate's planned minutes at this stop, past the charge (Sunday's hour at Florence). */
  stay_min?: number;
  /** Nate's notes for this stop: the charge level to watch for and the weather. */
  notes?: string[];
  /** Nate's planned meal stop (Sunday's Emporia lunch, Florence dinner): the food run goes here. */
  meal?: boolean;
  /** How the meal works at this stop, in place of the generic food-run line (Cracker Barrel picked up on the way). */
  meal_note?: string;
}

export interface GraphLeg {
  id: string;
  from: string;
  to: string;
  miles: number;
  base_minutes: number;
  planned_stops_detail: { base: GraphStop[]; cold: GraphStop[] };
  /** Set on legs that replace an I-95 leg, such as the Tappan Zee bypass. */
  variant?: "BYPASS";
  /** Re-routed to a hotel's verified address (ROVER model only). */
  fixed?: boolean;
}

interface GraphNode {
  id: string;
  name: string;
  type?: string;
  kw?: number;
  geo_quality?: string;
}

interface TripGraph {
  nodes: GraphNode[];
  legs: GraphLeg[];
}

const graph = graphJson as TripGraph;

export const PACK_KWH = 123;
export const SOC_FLOOR = 0.1;
export const SOC_MAX = 0.8;
/** Nothing charges past a full pack. */
export const SOC_FULL = 1;
/**
 * Above 80% a Supercharger tapers. Planning estimate: the top of the pack charges at about 35% of the
 * day's average rate (about 50 kW on a 140 kW average), so 80% to 90% takes roughly 15 minutes.
 */
export const TAPER_SHARE = 0.35;
export const SOC_TARGET = 0.2;
export const SOC_FLAG = 0.2;
export const OVERHEAD_MIN = 5;
export const TAKEOUT_MIN = 25;
export const FIELD_MIN = 20;
export const SPEED_FACTOR = 0.82;
export const LIMIT_HOURS = 8.5;
export const NEAR_HOURS = 8.0;
export const MIN_REST_MIN = 480;
export const FRI_SOFT_MIN = 17 * 60;
export const FRI_HARD_MIN = 19 * 60;

export const SCENARIOS: Record<
  ScenarioId,
  { id: ScenarioId; eff: number; chargeKw: number; florenceKw: number; delayMin: number }
> = {
  BASE: { id: "BASE", eff: 2.3, chargeKw: 140, florenceKw: 100, delayMin: 0 },
  COLD: { id: "COLD", eff: 2.0, chargeKw: 115, florenceKw: 85, delayMin: 0 },
  DELAY: { id: "DELAY", eff: 2.3, chargeKw: 140, florenceKw: 100, delayMin: 60 },
};

export const DAY_META: Record<
  DayId,
  { date: string; weekday: string; shortLabel: string; index: number; delay: boolean; sleepChain: boolean }
> = {
  WED: { date: "2026-12-16", weekday: "Wednesday", shortLabel: "Wed 16", index: 0, delay: true, sleepChain: false },
  THU: { date: "2026-12-17", weekday: "Thursday", shortLabel: "Thu 17", index: 1, delay: true, sleepChain: true },
  FRI: { date: "2026-12-18", weekday: "Friday", shortLabel: "Fri 18", index: 2, delay: false, sleepChain: false },
  // Dec 26: the drive home moved up two days. The ids stay MON, TUE and WEDR; the days are Sat 26, Sun 27 and Mon 28.
  MON: { date: "2026-12-26", weekday: "Saturday", shortLabel: "Sat 26", index: 10, delay: false, sleepChain: false },
  TUE: { date: "2026-12-27", weekday: "Sunday", shortLabel: "Sun 27", index: 11, delay: false, sleepChain: false },
  WEDR: { date: "2026-12-28", weekday: "Monday", shortLabel: "Mon 28", index: 12, delay: false, sleepChain: false },
};

export const DAY_ORDER: DayId[] = ["WED", "THU", "FRI", "MON", "TUE", "WEDR"];

const NODE: Record<ChoiceDayId, Record<Letter, string>> = {
  WED: { A: "WED_A", B: "WED_B", C: "WED_C" },
  // Dec 17: Rover's Thursday options push past DC (Columbia MD) and Baltimore (Newark DE). The workbook keeps Wilson and Emporia.
  THU: { A: "THU_DE", B: "THU_MD", C: "THU_C" },
  // Dec 26: leaving Bethany at 9 PM Saturday, the first night is short: Columbia MD, Newark DE or Cranbury NJ.
  // Dec 26, 9:16 PM: A about 2:00 to 2:30 AM (Aberdeen MD), B about 1:30 to 1:45 (Newark DE), C about 12:45 to 1:00 (Mount Laurel NJ).
  MON: { A: "MON_EL", B: "MON_NW", C: "MON_ML" },
  TUE: { A: "TUE_A", B: "TUE_B", C: "TUE_C" },
};

export const SHORT_PLACE: Record<ChoiceDayId, Record<Letter, string>> = {
  WED: { A: "Jacksonville", B: "St. Augustine", C: "Daytona" },
  THU: { A: "Newark DE", B: "Columbia MD", C: "Colonial Heights" },
  MON: { A: "Elkton MD", B: "Newark DE", C: "Mount Laurel NJ" },
  TUE: { A: "Florence", B: "Pooler", C: "Jacksonville" },
};

const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
const legs = new Map(graph.legs.map((leg) => [leg.id, leg]));

interface BypassFile {
  via: { name: string; lat: number; lon: number };
  legs: GraphLeg[];
}
const bypass = bypassJson as BypassFile;
const bypassLegs = new Map(bypass.legs.map((leg) => [leg.id, leg]));
const fixedLegs = new Map((fixesJson as { legs: GraphLeg[] }).legs.map((leg) => [leg.id, leg]));

/** The point every bypass leg passes through, for live routing and map links. */
export const BYPASS_VIA = bypass.via;
const daylight = daylightJson as Record<string, { sunrise: number; sunset: number }>;

export function nodeName(id: string): string {
  return nodes.get(id)?.name ?? id;
}

export function isPlaceholder(id: string): boolean {
  return nodes.get(id)?.geo_quality === "PLACEHOLDER";
}

const WORKBOOK_THU: Record<Letter, string> = { A: "THU_A", B: "THU_B", C: "THU_C" };
const WORKBOOK_MON: Record<Letter, string> = { A: "THU_C", B: "THU_B", C: "THU_A" };

/** The hotel node behind a night's option. Only Rover (model "ROVER") has the Dec 17 Thursday hotels. */
export function choiceNode(day: ChoiceDayId, letter: Letter, model?: PlanInput["model"]): string {
  if (day === "THU" && model !== "ROVER") return WORKBOOK_THU[letter];
  if (day === "MON" && model !== "ROVER") return WORKBOOK_MON[letter];
  return NODE[day][letter];
}

/**
 * The leg the plan drives. BYPASS swaps in the Tappan Zee version; `fixes` (the ROVER model)
 * swaps in legs re-routed to verified hotel addresses. Neither applies to the workbook.
 */
export function legBetween(from: string, to: string, route: RouteId = "I95", fixes = false): GraphLeg {
  if (route === "BYPASS") {
    const alt = bypassLegs.get(`${from}>${to}`);
    if (alt) return alt;
  }
  if (fixes) {
    const fixed = fixedLegs.get(`${from}>${to}`);
    if (fixed) return fixed;
  }
  const leg = legs.get(`${from}>${to}`);
  if (!leg) throw new Error(`No leg ${from}>${to}`);
  return leg;
}

export function sunFor(from: string, to: string, via?: string): { sunrise: number; sunset: number } {
  const key = via ? `${from}>${via}>${to}` : `${from}>${to}`;
  const sun = daylight[key];
  if (!sun) throw new Error(`No daylight for ${key}`);
  return sun;
}

/** Friday and Monday run north of Virginia in late December, so they plan cold unless told otherwise. */
export const COLD_DAYS_DEFAULT: DayId[] = ["FRI", "MON"];

/** The weather numbers one day plans with: cold all trip, or cold on the cold days only. */
export function dayScenario(input: Pick<PlanInput, "scenario" | "coldDays">, day: DayId): ScenarioId {
  // Only the normal case takes per-day cold; the cold and delay cases apply to every day.
  if (input.scenario !== "BASE") return input.scenario;
  return (input.coldDays ?? COLD_DAYS_DEFAULT).includes(day) ? "COLD" : "BASE";
}

export function allLegs(): GraphLeg[] {
  return graph.legs;
}

/** The Tappan Zee bypass versions of the legs that have one. */
export function allBypassLegs(): GraphLeg[] {
  return [...bypassLegs.values()];
}

/** Peak kW of a planned stop's site, when the charger list knows it. */
export function stopPeakKw(stop: { supercharge_info_id?: number; name: string }): number | undefined {
  if (stop.supercharge_info_id != null) {
    const byId = nodes.get(`SC_${stop.supercharge_info_id}`);
    if (byId?.kw) return byId.kw;
  }
  const wanted = stop.name.toLowerCase();
  for (const node of graph.nodes) {
    if (node.type === "charger" && node.kw && node.name.toLowerCase().replace(/^supercharger\s+/, "") === wanted) return node.kw;
  }
  return undefined;
}

/** The graph node behind a route-sketch stop, by its Supercharger id or its name. */
export function stopNodeId(stop: { supercharge_info_id?: number; name: string }): string | null {
  if (stop.supercharge_info_id != null && nodes.has(`SC_${stop.supercharge_info_id}`)) return `SC_${stop.supercharge_info_id}`;
  const wanted = stop.name.toLowerCase().replace(/^supercharger\s+/, "");
  for (const node of graph.nodes) {
    if (node.type === "charger" && node.name.toLowerCase().replace(/^supercharger\s+/, "") === wanted) return node.id;
  }
  return null;
}

/** V2 sites peak at 150 kW and carry the short cables. */
export const V2_PEAK_KW = 150;

/** True when this leg id has a Tappan Zee version. */
export function hasBypass(legId: string): boolean {
  return bypassLegs.has(legId);
}

export function parseClock(hm: string): number {
  const [hRaw, mRaw] = hm.split(":");
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h) || !Number.isFinite(m)) throw new Error(`Bad time ${hm}`);
  return h * 60 + m;
}

export const SHEET_DEPARTURES: Record<DayId, string> = {
  WED: "16:15",
  THU: "08:00",
  FRI: "06:30",
  MON: "08:00",
  TUE: "07:00",
  WEDR: "08:30",
};

/** App default. Wednesday is 5:00 PM; the stress-test workbook used 4:15 PM. */
export const APP_DEFAULTS: PlanInput = {
  selections: { WED: "A", THU: "B", MON: "A", TUE: "B" },
  halftime: { TUE: 0 },
  // Dec 26: the drive home starts Saturday at 9:00 PM. Saturday night is Aberdeen (A); Sunday leaves the hotel at 8:00 AM
  // for breakfast on the charger, Monday at 8:30 AM.
  departures: { ...SHEET_DEPARTURES, WED: "17:00", MON: "21:00", TUE: "07:30", WEDR: "08:30" },
  startSocWednesday: 1,
  morningSoc: 1,
  scenario: "BASE",
  coldDays: ["FRI", "MON"],
  florenceMinutes: 90,
  route: "BYPASS",
  model: "ROVER",
  workWindow: { start: "13:00", end: "13:30" },
};

export const BYPASS_NOTE =
  "Friday runs the I-287 / Tappan Zee bypass around New York City. Free-flow routing has it about 11 mi and 16 min longer than I-95 through the Bronx, but free-flow can't see Bronx traffic. Live traffic replaces these minutes as departure gets close.";

export const I95_NOTE =
  "Friday is on I-95 through the Bronx, the route the stress-test workbook scores. The I-287 / Tappan Zee bypass is the default.";

export const TUESDAY_NOTE =
  "Tuesday always ends at a second hotel. Driving home from the Monday stop is not an option.";

/** A day's starting charge: the truck's own when Rover has it, else the setting. */
export function startSocFor(input: PlanInput, dayId: DayId): number {
  const live = input.startSocByDay?.[dayId];
  if (live != null && Number.isFinite(live)) return Math.min(1, Math.max(0.02, live));
  return dayId === "WED" ? input.startSocWednesday : input.morningSoc;
}

/** How far the truck's real efficiency runs from the planning figures, kept to a sane band. */
export function effScale(input: Pick<PlanInput, "efficiencyScale">): number {
  const s = input.efficiencyScale;
  return s != null && Number.isFinite(s) && s > 0 ? Math.min(1.5, Math.max(0.6, s)) : 1;
}
