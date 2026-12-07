import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, SHEET_DEPARTURES, dayById, planTrip, type PlanInput } from "../../src/engine";
import { composeAdjustments, resolveLivePlan } from "../../src/conditions/resolve";

function sheet(wed: "A" | "B" | "C" = "A"): PlanInput {
  return {
    selections: { WED: wed, THU: "B", MON: "A", TUE: "B" },
    departures: { ...SHEET_DEPARTURES },
    startSocWednesday: 1,
    morningSoc: 0.9,
    scenario: "BASE",
    florenceMinutes: 90,
  };
}

describe("re-solve", () => {
  it("leaves the workbook plan alone when no live minutes are passed", () => {
    const input = sheet();
    const plain = planTrip(input);
    const again = planTrip({ ...input, legMinutes: {}, legEfficiency: {} });
    expect(again.days.map((day) => day.arriveAbs.likely)).toEqual(plain.days.map((day) => day.arriveAbs.likely));
    expect(again.northboundStatus).toBe(plain.northboundStatus);
    expect(resolveLivePlan(input, []).days.map((day) => day.driveMinutes.likely)).toEqual(
      plain.days.map((day) => day.driveMinutes.likely),
    );
  });

  it("shifts arrival and can trip the 8.5-hour flag", () => {
    const input = sheet();
    const base = planTrip(input);
    const wed = dayById(base, "WED");
    const shifted = resolveLivePlan(input, [{ legId: "ORIGIN>WED_A", minutes: wed.driveMinutes.likely + 90 }]);
    expect(dayById(shifted, "WED").driveMinutes.likely).toBeCloseTo(wed.driveMinutes.likely + 90, 4);
    expect(dayById(shifted, "WED").arriveAbs.likely).toBeCloseTo(wed.arriveAbs.likely + 90, 4);

    const over = resolveLivePlan(input, [{ legId: "ORIGIN>WED_A", minutes: 10 * 60 }]);
    expect(dayById(over, "WED").driveHours.likely).toBeGreaterThan(8.5);
    expect(dayById(over, "WED").flags.some((flag) => flag.ruleId === "SOFT_LIMIT_8_5H" && flag.severity === "fail")).toBe(true);
    expect(dayById(over, "THU").pushedByRest).toBe(true);
  });

  it("uses 2.0 mi/kWh to change arrival state of charge and can add a charge stop", () => {
    const input = sheet("C");
    const base = planTrip(input);
    const wed = dayById(base, "WED");
    const colder = resolveLivePlan(input, [
      { legId: "ORIGIN>WED_C", minutes: wed.driveMinutes.likely, efficiency: 2 },
    ]);
    const expected = 1 - wed.miles / 2 / 123;
    expect(dayById(colder, "WED").arrivalSoc).toBeCloseTo(expected, 4);
    expect(dayById(colder, "WED").arrivalSoc).toBeLessThan(wed.arrivalSoc);
    expect(dayById(colder, "WED").chargeStopCount).toBe(0);

    const stopped = resolveLivePlan(input, [
      { legId: "ORIGIN>WED_C", minutes: wed.driveMinutes.likely, efficiency: 1.6 },
    ]);
    expect(dayById(stopped, "WED").chargeStopCount).toBeGreaterThan(wed.chargeStopCount);
  });

  it("pads live minutes and leaves a typed ETA alone", () => {
    const rows = composeAdjustments([
      { legId: "ORIGIN>WED_A", plannedMinutes: 200, liveMinutes: 220, effect: { legId: "ORIGIN>WED_A", padding: 0.1, coldFraction: 1, efficiency: 2 } },
      { legId: "ORIGIN>WED_B", plannedMinutes: 200, liveMinutes: 220, manualMinutes: 180, effect: { legId: "ORIGIN>WED_B", padding: 0.4, coldFraction: 0, efficiency: undefined } },
    ]);
    expect(rows[0].minutes).toBeCloseTo(242, 5);
    expect(rows[0].efficiency).toBe(2);
    expect(rows[1].minutes).toBe(180);
  });

  it("still accepts the app default input", () => {
    expect(planTrip(APP_DEFAULTS).days).toHaveLength(6);
  });
});
