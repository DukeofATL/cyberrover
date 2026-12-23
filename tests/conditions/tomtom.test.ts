import { describe, expect, it } from "vitest";
import incidents from "../fixtures/conditions/tomtom-incidents.json";
import route from "../fixtures/conditions/tomtom-route.json";
import { incidentsNearRoute, legTrafficFromSummary, parseRoute } from "../../src/conditions/tomtom";

describe("TomTom parsing", () => {
  it("reads live time, delay versus typical, and the polyline", () => {
    const parsed = parseRoute(route);
    const leg = legTrafficFromSummary(
      { id: "ORIGIN>WED_C", from: { lat: 26.32, lon: -80.13 }, to: { lat: 27.8, lon: -80.7 }, departAt: "2026-12-16T17:00:00-05:00" },
      parsed.summary,
      parsed.polyline,
    );
    expect(leg.liveMinutes).toBe(120);
    expect(leg.typicalMinutes).toBe(110);
    expect(leg.delayMinutes).toBe(10);
    expect(leg.freeFlowMinutes).toBe(100);
    expect(leg.distanceMiles).toBeCloseTo(100, 0);
    expect(leg.polyline).toHaveLength(3);
    expect(leg.links.google).toContain("travelmode=driving");
    expect(leg.links.waze).toContain("navigate=yes");
  });

  it("keeps incidents within about 1 km and drops the rest", () => {
    const line = [
      { lat: 26.32, lon: -80.13 },
      { lat: 27.0, lon: -80.4 },
      { lat: 27.8, lon: -80.7 },
    ];
    const kept = incidentsNearRoute(incidents, line);
    expect(kept.map((incident) => incident.id).sort()).toEqual(["on-route", "on-route-line"]);
    expect(kept.find((incident) => incident.id === "on-route")?.description).toBe("Accident");
    expect(kept.find((incident) => incident.id === "on-route-line")?.description).toBe("Closed");
  });
});
