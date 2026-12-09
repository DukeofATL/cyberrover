import { describe, expect, it } from "vitest";
import alerts from "../fixtures/conditions/nws-alerts.json";
import hourly from "../fixtures/conditions/nws-hourly.json";
import points from "../fixtures/conditions/nws-points.json";
import { buildCorridor, effectsForLeg, mergeBands, type CorridorSample } from "../../src/conditions/corridor";
import { emptyWeatherCache } from "../../src/conditions/weather";
import type { Fetcher } from "../../src/conditions/http";

function sample(partial: Partial<CorridorSample> & Pick<CorridorSample, "eta" | "condition" | "severity">): CorridorSample {
  return {
    legId: "A>B",
    lat: 0,
    lon: 0,
    miles: 0,
    place: "Here",
    tempF: 70,
    feelsLikeF: 70,
    windMph: 5,
    precipProbability: 0,
    padding: 0,
    cold: false,
    ...partial,
  };
}

describe("corridor bands", () => {
  it("merges adjacent samples that share a condition", () => {
    const bands = mergeBands([
      sample({ eta: "2026-12-16T17:00:00-05:00", condition: "Rain", severity: "minor", place: "Daytona" }),
      sample({ eta: "2026-12-16T18:00:00-05:00", condition: "Rain", severity: "minor" }),
      sample({ eta: "2026-12-16T19:00:00-05:00", condition: "Heavy snow", severity: "severe", place: "Florence" }),
      sample({ eta: "2026-12-16T20:00:00-05:00", condition: "Heavy snow", severity: "severe" }),
    ]);
    expect(bands).toHaveLength(2);
    expect(bands[0]).toMatchObject({ startTime: "2026-12-16T17:00:00-05:00", endTime: "2026-12-16T18:00:00-05:00", nearPlace: "Daytona", condition: "Rain" });
    expect(bands[1].nearPlace).toBe("Florence");
    expect(bands[1].severity).toBe("severe");
    expect(bands[1].endTime).toBe("2026-12-16T20:00:00-05:00");
  });

  it("turns cold miles into 2.0 mi/kWh and weights padding", () => {
    const samples = [
      sample({ eta: "a", miles: 0, condition: "Clear", severity: "none", tempF: 70, cold: false, padding: 0 }),
      sample({ eta: "b", miles: 25, condition: "Heavy snow", severity: "severe", tempF: 30, cold: true, padding: 0.25 }),
    ];
    const effect = effectsForLeg("A>B", samples, 2.3);
    expect(effect.padding).toBeCloseTo(0.125, 5);
    expect(effect.coldFraction).toBeCloseTo(0.5, 5);
    expect(effect.efficiency).toBeCloseTo(2.15, 3);
    expect(effectsForLeg("A>B", samples, 2.0).efficiency).toBeUndefined();
  });
});

describe("corridor fetch", () => {
  it("samples the polyline, dedupes the grid, and dedupes alerts", async () => {
    let hourlyHits = 0;
    let pointHits = 0;
    let alertHits = 0;
    const fetcher: Fetcher = async (url) => {
      if (url.includes("/points/")) {
        pointHits += 1;
        return new Response(JSON.stringify(points), { status: 200 });
      }
      if (url.includes("forecast/hourly")) {
        hourlyHits += 1;
        return new Response(JSON.stringify(hourly), { status: 200 });
      }
      if (url.includes("alerts/active")) {
        alertHits += 1;
        return new Response(JSON.stringify(alerts), { status: 200 });
      }
      return new Response("no", { status: 404 });
    };
    const pointsOnRoute = [];
    for (let step = 0; step <= 4; step += 1) pointsOnRoute.push({ lat: 29.2 + step * 0.01, lon: -81.02 });
    const report = await buildCorridor(
      [
        {
          id: "ORIGIN>WED_C",
          points: pointsOnRoute,
          departAt: "2026-12-16T17:00:00-05:00",
          durationMinutes: 120,
          miles: 80,
        },
      ],
      { fetcher, cache: emptyWeatherCache(), baselineEff: 2.3 },
    );
    expect(report.samples.length).toBeGreaterThan(1);
    expect(hourlyHits).toBe(1);
    expect(pointHits).toBeGreaterThan(0);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0].severity).toBe("Severe");
    expect(report.alerts[0].event).toBe("Winter Storm Warning");
    expect(alertHits).toBeGreaterThan(0);
    expect(alertHits).toBeLessThan(report.samples.length + 1);
  });
});

describe("temperature efficiency curve", () => {
  it("slides from 2.3 at 60°F to 2.0 at 32°F instead of switching at 40°F", async () => {
    const { tempEfficiencyFactor } = await import("../../src/conditions/corridor");
    expect(2.3 * tempEfficiencyFactor(70, 2.3)).toBeCloseTo(2.3, 6);
    expect(2.3 * tempEfficiencyFactor(60, 2.3)).toBeCloseTo(2.3, 6);
    expect(2.3 * tempEfficiencyFactor(46, 2.3)).toBeCloseTo(2.15, 6);
    expect(2.3 * tempEfficiencyFactor(32, 2.3)).toBeCloseTo(2.0, 6);
    expect(2.3 * tempEfficiencyFactor(10, 2.3)).toBeCloseTo(2.0, 6);
    expect(2.3 * tempEfficiencyFactor(41, 2.3)).toBeLessThan(2.3 * tempEfficiencyFactor(55, 2.3));
  });
});
