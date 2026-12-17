import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";

describe("Dec 17 renovation", () => {
  it("keeps charging through a stop that's held long for the family, and the stops after need less", () => {
    const plan = planTrip(APP_DEFAULTS);
    for (const id of ["FRI", "MON", "TUE"] as const) {
      const s = daySchedule(plan, APP_DEFAULTS, id);
      for (const stop of s.stops.filter((st) => st.kind === "charge" && st.minutes > st.chargeMin + 3)) {
        expect(stop.departSoc, `${id} ${stop.name}`).toBeGreaterThan(0.5);
      }
      expect(s.soc.end, id).toBeGreaterThanOrEqual(0.195);
    }
  });

  it("never keeps a charge stop that adds under 5% when the next charger is still in reach", () => {
    const plan = planTrip(APP_DEFAULTS);
    for (const id of ["WED", "THU", "FRI", "MON", "TUE", "WEDR"] as const) {
      const s = daySchedule(plan, APP_DEFAULTS, id);
      s.stops.forEach((stop, i) => {
        if (stop.kind !== "charge" || stop.food || stop.field || i === s.stops.length - 1) return;
        const gain = stop.departSoc - stop.arriveSoc;
        if (gain < 0.05) expect(s.stops[i + 1].arriveSoc - gain, `${id} ${stop.name}`).toBeLessThan(0.195);
      });
    }
  });

  it("puts a stop added on the road into the day and moves the arrival by its minutes", () => {
    const plain = daySchedule(planTrip(APP_DEFAULTS), APP_DEFAULTS, "FRI");
    const input = { ...APP_DEFAULTS, extraStops: [{ id: "x1", dayId: "FRI" as const, mile: 40, minutes: 45, charging: false, label: "Added stop" }] };
    const withStop = daySchedule(planTrip(input), input, "FRI");
    const added = withStop.stops.find((st) => st.kind === "extra")!;
    expect(added).toBeTruthy();
    expect(added.mile).toBe(40);
    const end = (s: typeof plain) => s.stops[s.stops.length - 1].arriveAbs;
    expect(end(withStop) - end(plain)).toBeCloseTo(45, 0);
  });

  it("counts the charge picked up at an added stop when the truck was plugged in", () => {
    const input = { ...APP_DEFAULTS, extraStops: [{ id: "x1", dayId: "FRI" as const, mile: 40, minutes: 45, charging: true, label: "Added stop, charging" }] };
    const s = daySchedule(planTrip(input), input, "FRI");
    const added = s.stops.find((st) => st.kind === "extra")!;
    expect(added.departSoc).toBeGreaterThan(added.arriveSoc + 0.05);
    // The next charger gets the extra charge, so its stop is shorter.
    const plain = daySchedule(planTrip(APP_DEFAULTS), APP_DEFAULTS, "FRI");
    const nextAfter = (sched: typeof s) => sched.stops.find((st) => st.kind === "charge" && st.mile > 40)!;
    expect(nextAfter(s).arriveSoc).toBeGreaterThan(nextAfter(plain).arriveSoc);
    expect(nextAfter(s).chargeMin).toBeLessThan(nextAfter(plain).chargeMin);
  });
});
