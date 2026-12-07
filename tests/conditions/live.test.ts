import { describe, expect, it } from "vitest";
import route from "../fixtures/conditions/tomtom-route.json";
import incidents from "../fixtures/conditions/tomtom-incidents.json";
import hourly from "../fixtures/conditions/nws-hourly.json";
import points from "../fixtures/conditions/nws-points.json";
import alerts from "../fixtures/conditions/nws-alerts.json";
import { SHEET_DEPARTURES, planTrip, type PlanInput } from "../../src/engine";
import { buildLivePlan } from "../../src/conditions/live";
import { API_LIMITS, tomtomKey } from "../../src/conditions/env";
import type { Fetcher } from "../../src/conditions/http";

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

describe("live plan", () => {
  it("re-solves from mocked TomTom minutes and keeps a manual override", async () => {
    const fetcher: Fetcher = async (url) => {
      if (url.includes("calculateRoute")) return new Response(JSON.stringify(route), { status: 200 });
      if (url.includes("incidentDetails")) return new Response(JSON.stringify(incidents), { status: 200 });
      if (url.includes("/points/")) return new Response(JSON.stringify(points), { status: 200 });
      if (url.includes("forecast/hourly")) return new Response(JSON.stringify(hourly), { status: 200 });
      if (url.includes("alerts")) return new Response(JSON.stringify(alerts), { status: 200 });
      if (url.includes("open-meteo")) return new Response(JSON.stringify({ reason: "out of range", error: true }), { status: 400 });
      return new Response("no", { status: 404 });
    };
    const base = planTrip(input());
    const live = await buildLivePlan(input(), { "ORIGIN>WED_A": 180 }, { fetcher });
    expect(live.plan.days[0].driveMinutes.likely).toBeCloseTo(180, 4);
    expect(live.baseline.days[0].driveMinutes.likely).toBeCloseTo(base.days[0].driveMinutes.likely, 4);
    expect(live.traffic?.legs.length).toBeGreaterThan(0);
    expect(live.chargers.stops.length).toBeGreaterThan(0);
    expect(live.decisions.deadlines).toHaveLength(4);
    expect(live.limitations.some((line) => line.includes("dukeofatl.github.io"))).toBe(false);
    expect(API_LIMITS.length).toBeGreaterThan(0);
    expect(tomtomKey()).toBe("Hfb2IcbtlXQX7rIIvkgSqHNP3Xm0t515");
    expect(tomtomKey("override-key")).toBe("override-key");
  });

  it("still returns a plan when TomTom rejects the referer", async () => {
    const fetcher: Fetcher = async (url) => {
      if (url.includes("tomtom")) {
        return new Response(JSON.stringify({ detailedError: { code: "InvalidReferer" } }), { status: 403 });
      }
      return new Response(JSON.stringify({ features: [], properties: { periods: [] } }), { status: 200 });
    };
    const live = await buildLivePlan(input(), {}, { fetcher });
    expect(live.plan.days).toHaveLength(6);
    expect(live.traffic?.errors[0].message).toMatch(/referer/i);
  });
});

describe("dead zone", () => {
  it("rejects when nothing answers so the last snapshot survives", async () => {
    const fetcher: Fetcher = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(buildLivePlan(input(), {}, { fetcher })).rejects.toThrow(/No live data/);
  });

  it("keeps typed Tesla minutes even with no signal", async () => {
    const fetcher: Fetcher = async () => {
      throw new TypeError("Failed to fetch");
    };
    const live = await buildLivePlan(input(), { "ORIGIN>WED_A": 200 }, { fetcher });
    expect(live.plan.days[0].driveMinutes.likely).toBeCloseTo(200, 4);
  });
});

describe("live data notes", () => {
  it("folds per-point forecast gaps and per-leg traffic errors into plain lines", async () => {
    const { userNotes } = await import("../../src/conditions/live");
    const notes = userNotes([
      "No hourly forecast for 2026-12-28T09:00 at 40.10,-74.50.",
      "No hourly forecast for 2026-12-28T10:00 at 39.90,-75.10.",
      "No hourly forecast for 2026-12-30T11:00 at 27.90,-80.60.",
      "ORIGIN>WED_A: HTTP 403",
      "THU_B>FLORENCE: HTTP 403",
    ]);
    expect(notes).toEqual([
      "No road forecast yet for Mon, Dec 28 to Wed, Dec 30. Forecasts reach about two weeks out, so these fill in as the day gets closer.",
      "Live traffic didn't load for 2 legs, so they use typical drive times.",
    ]);
  });
});

describe("userNotes on older saved data", () => {
  it("drops maintainer notes", async () => {
    const { API_LIMITS } = await import("../../src/conditions/env");
    const { userNotes } = await import("../../src/conditions/live");
    expect(userNotes([...API_LIMITS, "No hourly forecast for 2026-12-28 at X"])).toHaveLength(1);
  });
});
