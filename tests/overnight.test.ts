import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";

const plan = planTrip(APP_DEFAULTS);
const night = (id: Parameters<typeof daySchedule>[2]) => {
  const s = daySchedule(plan, APP_DEFAULTS, id);
  return { s, n: s.stops[s.stops.length - 1].overnight };
};

describe("overnight charge", () => {
  it("schedules a Supercharger trip after each hotel arrival, up to the morning level", () => {
    for (const id of ["WED", "THU", "MON", "TUE"] as const) {
      const { s, n } = night(id);
      expect(n, id).toBeDefined();
      expect(n!.toSoc).toBe(APP_DEFAULTS.morningSoc);
      expect(n!.fromSoc).toBeCloseTo(s.soc.end, 5);
      expect(n!.miles).toBeLessThan(n!.hotelEv ? 9 : 5);
      expect(n!.doneAbs).toBeGreaterThan(s.stops[s.stops.length - 1].arriveAbs);
      expect(s.stops[s.stops.length - 1].tasks.some((t) => t.text.startsWith("Charge tonight"))).toBe(true);
    }
  });

  it("puts Wednesday's charge at the Jacksonville charger next to the hotel", () => {
    const { n } = night("WED");
    expect(n!.name).toMatch(/Jacksonville/);
    expect(n!.totalMin).toBeGreaterThan(40);
  });

  it("skips Bethany and home", () => {
    expect(night("FRI").n).toBeUndefined();
    expect(night("WEDR").n).toBeUndefined();
  });

  it("needs no trip when the truck arrives above the morning level", () => {
    const input = { ...APP_DEFAULTS, morningSoc: 0.15 };
    const s = daySchedule(planTrip(input), input, "THU");
    expect(s.stops[s.stops.length - 1].overnight).toBeUndefined();
  });

  it("adds the LIVE laptop check on Thursday only", () => {
    expect(night("THU").s.checklist.some((c) => c.text.includes("LIVE"))).toBe(true);
    expect(night("FRI").s.checklist.some((c) => c.text.includes("LIVE"))).toBe(false);
  });
});
