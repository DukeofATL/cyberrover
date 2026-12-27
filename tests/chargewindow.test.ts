import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";

// Sunday's halftime and Saturday's night drive (Dec 26) change the family layer on purpose; these checks cover the rest.
const BASE = { ...APP_DEFAULTS, halftime: {} };
const plan = planTrip(BASE);
const roverDays = plan.days.filter((d) => d.family && d.id !== "MON");

describe("family time fits inside each charge", () => {
  it("plans every non-windowed rover day around its charges", () => {
    expect(roverDays.map((d) => d.id)).toEqual(["WED", "FRI", "TUE", "WEDR"]);
  });

  it("uses the engine's own minutes at every charge stop", () => {
    // Sunday's legs carry stops picked at the truck's real efficiency, so they don't line up one for one with the engine's.
    for (const day of roverDays.filter((d) => d.id !== "TUE")) {
      const s = daySchedule(plan, BASE, day.id);
      const middle = s.stops.filter((st) => st.kind === "charge" || st.kind === "work");
      // A stop held longer for the family charges the whole time, so it can only be at or above the engine's minutes.
      middle.forEach((st, i) => expect(st.chargeMin).toBeGreaterThanOrEqual(day.family!.stopMinutes[i] - 1e-6));
    }
  });

  it("puts the food run and the throw at one long charge with no extra wait when the charge covers them", () => {
    for (const id of ["FRI"] as const) {
      const s = daySchedule(plan, BASE, id);
      const stop = s.stops.find((st) => st.food && st.field)!;
      expect(stop).toBeTruthy();
      expect(stop.minutes).toBeCloseTo(stop.chargeMin, 0);
      expect(stop.tasks.some((t) => /food run .* while the other takes Nash for his throw/.test(t.text))).toBe(true);
    }
  });

  it("puts Sunday's lunch at Emporia as Nate planned: Cracker Barrel picked up on the way, no throw, and dinner at Florence", () => {
    const sun = daySchedule(plan, BASE, "TUE");
    const meals = sun.stops.filter((st) => st.food).map((st) => st.name);
    expect(meals).toEqual(["Emporia, VA", "Florence, SC"]);
    const emporia = sun.stops.find((st) => st.name === "Emporia, VA")!;
    expect(emporia.field).toBe(false);
    expect(emporia.departSoc).toBeGreaterThanOrEqual(0.795);
    expect(emporia.tasks.some((t) => /Cracker Barrel/.test(t.text))).toBe(true);
    expect(emporia.tasks.some((t) => /^Food run:/.test(t.text))).toBe(false);
    expect(sun.stops.some((st) => st.name.startsWith("Halifax"))).toBe(false);
  });

  it("gives every charge stop a line on what fills the time", () => {
    for (const day of roverDays) {
      const s = daySchedule(plan, BASE, day.id);
      for (const st of s.stops.filter((x) => x.kind === "charge")) {
        expect(st.tasks.some((t) => t.who === "Everyone" && /min on the charger/.test(t.text))).toBe(true);
      }
    }
  });

  it("suggests dinner during an early evening hotel charge", () => {
    // Sunday to Florence gets in late afternoon without the halftime: dinner near the charger, or a dinner run after 5.
    const input = { ...BASE, selections: { ...BASE.selections, TUE: "A" as const } };
    const mon = daySchedule(planTrip(input), input, "TUE");
    const last = mon.stops[mon.stops.length - 1];
    expect(last.tasks.some((t) => /Pick up dinner near the charger|pair it with a dinner run/.test(t.text))).toBe(true);
  });
});

import { orderFor, placesFor } from "../src/rover/places";
describe("your orders", () => {
  it("matches a chain by the start of the spot's name", () => {
    expect(orderFor("Wawa (at the Supercharger)")).toBeUndefined();
    expect(orderFor("Starbucks (at the Supercharger)")).toMatch(/white mocha/);
    expect(orderFor("First Watch")).toMatch(/orange juice/);
  });
  it("fills spots without their own line, and marks unknown food as to come", () => {
    const wed = placesFor("WED_A");
    expect(wed.food!.find((p) => p.name === "Waffle House")!.dish).toMatch(/All-Star/);
    expect(wed.food!.find((p) => p.name === "Denny's")!.dish).toBe("Order to come");
  });
});
