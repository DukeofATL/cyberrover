import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip } from "../src/engine";
import { BRODY_STRETCH_MIN, daySchedule } from "../src/rover/schedule";

describe("Brody breaks", () => {
  const plan = planTrip(APP_DEFAULTS);
  const schedules = DAY_ORDER.map((id) => daySchedule(plan, APP_DEFAULTS, id));

  it("names a break for every stretch past the target, on the day's side of the road", () => {
    for (const s of schedules) {
      const northbound = ["WED", "THU", "FRI"].includes(s.dayId);
      s.stops.forEach((stop, i) => {
        if (i === 0 || stop.arriveAbs - s.stops[i - 1].departAbs <= BRODY_STRETCH_MIN) return;
        const brk = s.breaks.find((b) => b.beforeStop === i);
        expect(brk, `${s.dayId} before ${stop.name}`).toBeDefined();
        expect(brk!.suggestion.spot.side).not.toBe(northbound ? "SB" : "NB");
        expect(brk!.suggestion.mile).toBeGreaterThan(s.stops[i - 1].mile);
        expect(brk!.suggestion.mile).toBeLessThan(stop.mile);
        expect(stop.tasks.find((t) => t.stretch)?.text).toContain(brk!.suggestion.spot.name);
      });
    }
  });

  it("brings both halves of Wednesday's long first leg under three hours", () => {
    const wed = schedules[0];
    const brk = wed.breaks[0].suggestion;
    expect(brk.before).toBeLessThanOrEqual(BRODY_STRETCH_MIN);
    expect(brk.after).toBeLessThanOrEqual(BRODY_STRETCH_MIN);
  });

  it("skips a welcome center that is shut when the truck passes", () => {
    const late = planTrip({ ...APP_DEFAULTS, departures: { ...APP_DEFAULTS.departures, THU: "18:00" } });
    const thu = daySchedule(late, { ...APP_DEFAULTS, departures: { ...APP_DEFAULTS.departures, THU: "18:00" } }, "THU");
    for (const b of thu.breaks) expect(b.suggestion.spot.hours === "24 hours" || !/Welcome|Visitor/.test(b.suggestion.spot.name)).toBe(true);
  });
});

describe("break hours", () => {
  it("passes over a closed welcome center", async () => {
    const { suggestBreak } = await import("../src/rover/breaks");
    // A straight line past the Port Wentworth welcome center, which closes at 5:30 PM.
    const line = [{ lat: 31.5, lon: -81.3 }, { lat: 32.9, lon: -81.05 }];
    const miles = [0, 98];
    const day = (clock: number) => suggestBreak("THU", line, miles, { mile: 0, departAbs: clock }, { mile: 98, arriveAbs: clock + 100 });
    expect(day(10 * 60)?.spot.name).toMatch(/Port Wentworth|Hardeeville/);
    expect(day(20 * 60)).toBeNull();
  });
});
