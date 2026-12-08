import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, dayById, planTrip, type TripPlan } from "../src/engine";
import { pushOnCall } from "../src/rover/pushon";

const input = { ...APP_DEFAULTS, selections: { ...APP_DEFAULTS.selections, THU: "B" as const } };
const baseline = planTrip(input);
const thu = dayById(baseline, "THU");
const fri = dayById(baseline, "FRI");
const withFriday = (hours: number): TripPlan => ({
  ...baseline,
  days: baseline.days.map((d) => (d.id === "FRI" ? { ...d, driveHours: { ...d.driveHours, likely: hours } } : d)),
});
const evening = (thu.workArrive?.windowEnd ?? thu.departAbs) + 30;
const arrive = thu.arriveAbs.likely;

describe("Thursday push-on call", () => {
  it("offers Colonial Heights when Friday's forecast is heavy, after LIVE and before Emporia", () => {
    const heavy = fri.driveHours.likely + 1.5;
    const call = pushOnCall({ input, livePlan: withFriday(heavy), baseline, nowAbs: evening, arriveAbs: arrive })!;
    expect(call).not.toBeNull();
    expect(call.friHere).toBeCloseTo(heavy);
    expect(call.friThere).toBeLessThan(heavy - 0.5);
    expect(call.extraMin).toBeGreaterThan(30);
    expect(call.arriveThereAbs).toBe(arrive + call.extraMin);
  });

  it("stays quiet on a normal Friday, before LIVE ends, after arriving, or when Thursday already ends elsewhere", () => {
    const heavy = withFriday(9);
    expect(pushOnCall({ input, livePlan: withFriday(7.2), baseline, nowAbs: evening, arriveAbs: arrive })).toBeNull();
    expect(pushOnCall({ input, livePlan: heavy, baseline, nowAbs: thu.departAbs + 10, arriveAbs: arrive })).toBeNull();
    expect(pushOnCall({ input, livePlan: heavy, baseline, nowAbs: arrive + 5, arriveAbs: arrive })).toBeNull();
    const thuC = { ...input, selections: { ...input.selections, THU: "C" as const } };
    expect(pushOnCall({ input: thuC, livePlan: heavy, baseline, nowAbs: evening, arriveAbs: arrive })).toBeNull();
  });
});
