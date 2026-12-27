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
    // Saturday's Aberdeen hotel charges in the morning instead (its own test below).
    for (const id of ["WED", "THU", "TUE"] as const) {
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

  it("skips the night trip at Edgewood and charges over breakfast at the Abingdon Wawa, then RISE Joppa, before Sunday's road", () => {
    const sat = night("MON");
    expect(sat.n).toBeUndefined();
    expect(sat.s.stops[sat.s.stops.length - 1].tasks.some((t) => t.text.startsWith("No charge tonight"))).toBe(true);
    const sun = daySchedule(plan, APP_DEFAULTS, "TUE");
    const [start, charge, errand] = sun.stops;
    expect(start.departSoc).toBeCloseTo(sat.s.soc.end, 5);
    expect(sun.soc.start).toBeCloseTo(sat.s.soc.end, 5);
    expect(charge.morning).toBe("charge");
    expect(charge.name).toMatch(/Abingdon/);
    expect(charge.departSoc).toBeCloseTo(0.9, 5);
    expect(charge.tasks.some((t) => /breakfast/i.test(t.text))).toBe(true);
    expect(errand.morning).toBe("errand");
    expect(errand.name).toMatch(/RISE Joppa/);
    const clock = ((errand.arriveAbs % 1440) + 1440) % 1440;
    expect(clock).toBeGreaterThanOrEqual(8 * 60);
    expect(errand.arriveAbs).toBeGreaterThanOrEqual(charge.departAbs);
    expect(sun.stops[3].arriveAbs).toBeGreaterThan(errand.departAbs);
    expect(sun.stops[3].arriveSoc).toBeLessThan(0.9);
    expect(sun.checklist.find((c) => c.who === "Truck")!.text).toMatch(/not charged last night/);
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

describe("Saturday night to Edgewood", () => {
  it("charges at North Brunswick Milltown Rd to Nate's 85%, with no second stop", () => {
    const sat = daySchedule(plan, APP_DEFAULTS, "MON");
    const charges = sat.stops.filter((s) => s.kind === "charge");
    expect(charges).toHaveLength(1);
    expect(charges[0].name).toMatch(/North Brunswick/);
    expect(charges[0].departSoc).toBeCloseTo(0.85, 5);
    expect(sat.soc.end).toBeGreaterThan(0.25);
  });
});

describe("Saturday night B, Newark DE", () => {
  it("ends at the Hilton, then drives to the Abingdon Wawa for breakfast and RISE Joppa on Sunday", () => {
    const input = { ...APP_DEFAULTS, selections: { ...APP_DEFAULTS.selections, MON: "B" as const } };
    const p = planTrip(input);
    const sat = daySchedule(p, input, "MON");
    expect(sat.stops[sat.stops.length - 1].name).toMatch(/Hilton Wilmington/);
    expect(sat.stops.filter((s) => s.kind === "charge")[0].departSoc).toBeCloseTo(0.75, 5);
    const sun = daySchedule(p, input, "TUE");
    const [, charge, errand] = sun.stops;
    expect(charge.name).toMatch(/Abingdon/);
    expect(charge.mile).toBeCloseTo(37, 5);
    expect(charge.arriveSoc).toBeLessThan(sat.soc.end - 0.1);
    expect(charge.arriveSoc).toBeGreaterThanOrEqual(0.195);
    expect(errand.name).toMatch(/RISE Joppa/);
  });
});
