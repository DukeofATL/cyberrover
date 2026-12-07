import { describe, expect, it } from "vitest";
import { bboxAreaKm2, distanceToPolyline, haversine, routeBoxes, samplePolyline } from "../../src/conditions/geo";

describe("route geometry", () => {
  it("measures a degree of latitude", () => {
    expect(haversine({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(69.09, 1);
  });

  it("samples about every 25 miles and keeps the end", () => {
    const miles = 100;
    const endLat = miles / 69.093;
    const samples = samplePolyline(
      [
        { lat: 0, lon: 0 },
        { lat: endLat, lon: 0 },
      ],
      25,
    );
    expect(samples[0].miles).toBe(0);
    expect(samples.map((sample) => Math.round(sample.miles))).toEqual([0, 25, 50, 75, 100]);
    expect(samples[samples.length - 1].lat).toBeCloseTo(endLat, 4);
  });

  it("keeps incident tiles under TomTom's area cap", () => {
    const points = [];
    for (let lat = 26; lat <= 42; lat += 0.2) points.push({ lat, lon: -80 + (lat - 26) * 0.3 });
    const boxes = routeBoxes(points);
    expect(boxes.length).toBeGreaterThan(1);
    for (const box of boxes) expect(bboxAreaKm2(box)).toBeLessThanOrEqual(8000);
  });

  it("measures distance from a point to a polyline", () => {
    const line = [
      { lat: 26, lon: -80 },
      { lat: 28, lon: -80 },
    ];
    expect(distanceToPolyline({ lat: 27, lon: -80 }, line)).toBeLessThan(0.2);
    expect(distanceToPolyline({ lat: 27, lon: -81 }, line)).toBeGreaterThan(50);
  });
});
