import { LIMIT_HOURS, dayById, planTrip, withChoice, type PlanInput, type TripPlan } from "../engine";
import { SHORT_PLACE } from "../engine/model";

/** Friday counts as heavy when the live forecast puts it over the 8.5-hour line; a typical Friday is about 8.3. */
export const HEAVY_FRIDAY_HOURS = LIMIT_HOURS;

export interface PushOn {
  /** Friday's forecast drive from tonight's planned stop, hours. */
  friHere: number;
  /** Friday's forecast drive if Thursday pushes on to the next hotel north, hours. */
  friThere: number;
  /** Extra minutes on the road tonight. */
  extraMin: number;
  /** When the next hotel north would be reached, trip minutes. */
  arriveThereAbs: number;
  hotelBooked: boolean;
  /** Tonight's planned stop and the one further north, short names. */
  here: string;
  there: string;
}

/**
 * Thursday evening, after LIVE and before reaching tonight's hotel: if the live forecast puts Friday over 8.5 hours,
 * offer to push on to the next hotel north, which moves part of Friday into Thursday night.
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
  // The next option north: C (Colonial Heights) pushes on to B (Columbia MD), B to A (Newark DE). A is as far as it goes.
  const next = input.selections.THU === "C" ? "B" : input.selections.THU === "B" ? "A" : null;
  if (!next) return null;
  const thu = dayById(livePlan, "THU");
  const afterLive = thu.workArrive?.windowEnd ?? thu.workArrive?.windowStart ?? thu.departAbs;
  if (nowAbs < afterLive || nowAbs >= arriveAbs) return null;
  const friHere = dayById(livePlan, "FRI").driveHours.likely;
  if (friHere <= HEAVY_FRIDAY_HOURS) return null;
  const alt = args.alt ?? planTrip(withChoice(input, "THU", next));
  const liveDelta = friHere - dayById(baseline, "FRI").driveHours.likely;
  const friThere = dayById(alt, "FRI").driveHours.likely + liveDelta;
  const extraMin = Math.round(dayById(alt, "THU").arriveAbs.likely - dayById(baseline, "THU").arriveAbs.likely);
  return {
    friHere,
    friThere,
    extraMin,
    arriveThereAbs: arriveAbs + extraMin,
    hotelBooked: !dayById(alt, "THU").placeholder,
    here: SHORT_PLACE.THU[input.selections.THU],
    there: SHORT_PLACE.THU[next],
  };
}
