import { describe, expect, it } from "vitest";
import { pickMinutes, setManualEta } from "../../src/conditions/eta";

describe("ETA sources", () => {
  it("prefers a manual override, then live traffic, then the plan", () => {
    expect(pickMinutes({ planned: 100, live: 130, manual: 90 })).toEqual({ minutes: 90, source: "manual" });
    expect(pickMinutes({ planned: 100, live: 130 })).toEqual({ minutes: 130, source: "live" });
    expect(pickMinutes({ planned: 100, live: Number.NaN, manual: 0 })).toEqual({ minutes: 100, source: "planned" });
  });

  it("clears a manual override when the minutes are blank", () => {
    expect(setManualEta({ "ORIGIN>WED_A": 80 }, "ORIGIN>WED_A", null)).toEqual({});
    expect(setManualEta({}, "ORIGIN>WED_A", 75)).toEqual({ "ORIGIN>WED_A": 75 });
  });
});
