import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip, SHEET_DEPARTURES, type PlanInput } from "../../src/engine";
import { decisionDeadlines } from "../../src/conditions/decisions";
import { nodePoint } from "../../src/conditions/graph";
import { haversine } from "../../src/conditions/geo";

function input(): PlanInput {
  return {
    selections: { WED: "A", THU: "B", MON: "A", TUE: "B" },
    departures: { ...SHEET_DEPARTURES },
    startSocWednesday: 1,
    morningSoc: 0.9,
    scenario: "BASE",
    florenceMinutes: 90,
  };
}

describe("decision deadlines", () => {
  it("keeps Wednesday B versus C open until Daytona, which is still on the way", () => {
    const plan = planTrip(input());
    const report = decisionDeadlines(input(), plan);
    const wed = report.deadlines.find((deadline) => deadline.dayId === "WED");
    expect(wed?.letter).toBe("C");
    expect(wed?.name.toLowerCase()).toMatch(/daytona/);
    expect(haversine(wed!, nodePoint("WED_C"))).toBeLessThan(5);
    expect(wed!.atAbs).toBeGreaterThan(plan.days[0].departAbs);
  });

  it("finds a fork on a detailed polyline", () => {
    const shared = Array.from({ length: 16 }, (_, index) => ({ lat: 26.32 + index * 0.05, lon: -80.13 }));
    const fork = shared[shared.length - 1];
    const towardB = [...shared, { lat: fork.lat + 0.4, lon: fork.lon }];
    const towardC = [...shared, { lat: fork.lat, lon: fork.lon + 0.4 }];
    const report = decisionDeadlines(input(), planTrip(input()), {
      polylines: { "ORIGIN>WED_B": towardB, "ORIGIN>WED_C": towardC },
    });
    const wed = report.deadlines.find((deadline) => deadline.dayId === "WED");
    expect(haversine(wed!, fork)).toBeLessThan(8);
  });

  it("reminds the hotel when the ETA is past 10:00 PM", () => {
    const report = decisionDeadlines(APP_DEFAULTS, planTrip(APP_DEFAULTS));
    const late = report.lateArrivals.find((item) => item.dayId === "WED");
    expect(late?.message).toMatch(/after 10:00 PM/);
    expect(late?.clock).toMatch(/PM/);
  });
});

describe("split search on full road geometry", () => {
  it("finds where two dense routes part without scanning the whole trip", async () => {
    const { lastNear } = await import("../../src/conditions/decisions");
    // Two 400-mile routes heading north with a point every 30 feet; they share the first 150 miles.
    const step = 30 / 5280 / 69;
    const shared = Array.from({ length: Math.round(150 / 69 / step) }, (_, i) => ({ lat: 27 + i * step, lon: -80.5 }));
    const top = shared[shared.length - 1];
    const tail = (dLon: number) =>
      Array.from({ length: Math.round(250 / 69 / step) }, (_, i) => ({ lat: top.lat + (i + 1) * step, lon: -80.5 + (dLon * (i + 1)) / 2000 }));
    const east = [...shared, ...tail(0.5)];
    const west = [...shared, ...tail(-0.5)];
    expect(east.length).toBeGreaterThan(60000);
    const t = performance.now();
    const near = lastNear(east, west, 1);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(near.miles).toBeGreaterThan(148);
    expect(near.miles).toBeLessThan(160);
  });
});
