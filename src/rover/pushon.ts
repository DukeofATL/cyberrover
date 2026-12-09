import { LIMIT_HOURS, dayById, planTrip, withChoice, type PlanInput, type TripPlan } from "../engine";

/** Friday counts as heavy when the live forecast puts it over the 8.5-hour line; a typical Friday is about 8.3. */
export const HEAVY_FRIDAY_HOURS = LIMIT_HOURS;

export interface PushOn {
  /** Friday's forecast drive from tonight's planned stop, hours. */
  friHere: number;
  /** Friday's forecast drive if Thursday pushes on to Colonial Heights, hours. */
  friThere: number;
  /** Extra minutes on the road tonight. */
  extraMin: number;
  /** When Colonial Heights would be reached, trip minutes. */
  arriveThereAbs: number;
  hotelBooked: boolean;
}

/**
 * Thursday evening, after LIVE and before reaching Emporia: if the live forecast puts Friday over 8.5 hours,
 * offer to push on to Colonial Heights, which moves about 45 minutes of Friday into Thursday night.
 */
export function pushOnCall(args: {
  input: PlanInput;
  /** The plan with live traffic, which reaches into Friday. */
  livePlan: TripPlan;
  /** The same picks with typical traffic. */
  baseline: TripPlan;
  nowAbs: number;
  /** Tonight's projected arrival at the current stop. */
  arriveAbs: number;
  alt?: TripPlan;
}): PushOn | null {
  const { input, livePlan, baseline, nowAbs, arriveAbs } = args;
  if (input.selections.THU !== "B") return null;
  const thu = dayById(livePlan, "THU");
  const afterLive = thu.workArrive?.windowEnd ?? thu.workArrive?.windowStart ?? thu.departAbs;
  if (nowAbs < afterLive || nowAbs >= arriveAbs) return null;
  const friHere = dayById(livePlan, "FRI").driveHours.likely;
  if (friHere <= HEAVY_FRIDAY_HOURS) return null;
  const alt = args.alt ?? planTrip(withChoice(input, "THU", "C"));
  const liveDelta = friHere - dayById(baseline, "FRI").driveHours.likely;
  const friThere = dayById(alt, "FRI").driveHours.likely + liveDelta;
  const extraMin = Math.round(dayById(alt, "THU").arriveAbs.likely - dayById(baseline, "THU").arriveAbs.likely);
  return { friHere, friThere, extraMin, arriveThereAbs: arriveAbs + extraMin, hotelBooked: !dayById(alt, "THU").placeholder };
}
