import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { foodAt, parseHours, placesFor } from "../src/rover/places";
import places from "../src/data/places.json";

const plan = planTrip(APP_DEFAULTS);

describe("food spots at every stop", () => {
  it("every surveyed spot has hours the app can read", () => {
    for (const [id, entry] of Object.entries(places.anchors as Record<string, { food?: { name: string; hours?: string }[] }>)) {
      for (const place of entry.food ?? []) {
        if (!place.hours) continue;
        const h = parseHours(place.hours);
        expect(h.allDay || h.opens != null || h.closes != null, `${id} ${place.name}: ${place.hours}`).toBe(true);
      }
    }
  });

  it("every planned food stop has at least three places open when you get there", () => {
    for (const day of DAY_ORDER) {
      for (const stop of daySchedule(plan, APP_DEFAULTS, day).stops) {
        // Halftime picks the stop nearest the middle of Sunday; with nothing scouted there it shows Find food links.
        if (!stop.food || (stop.halftime && placesFor(stop.nodeId).food == null)) continue;
        const rows = foodAt(placesFor(stop.nodeId).food, stop.arriveAbs, Math.max(stop.departAbs, stop.arriveAbs));
        const open = rows.filter((r) => r.state === "open" || r.state === "closing");
        expect(open.length, `${day} ${stop.name}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("keeps the list order and moves closed places to the end", () => {
    const rows = foodAt(
      [
        { name: "Late", hours: "5 PM to 9 PM" },
        { name: "Lunch", hours: "11 AM to 3 PM" },
        { name: "All day", hours: "24 hours" },
      ],
      12 * 60,
      12 * 60 + 30,
    );
    expect(rows.map((r) => r.place.name)).toEqual(["Lunch", "All day", "Late"]);
    expect(rows[2].state).toBe("closed");
  });

  it("fills a chain's order and leaves a local spot's known-for line alone", () => {
    const daytona = placesFor("SC_2468").food ?? [];
    expect(daytona.find((p) => p.name === "Raising Cane's")?.known).toMatch(/chicken fingers/i);
    expect(daytona.find((p) => p.name.startsWith("Chick-fil-A"))?.dish).toMatch(/grilled nuggets/i);
  });
});
