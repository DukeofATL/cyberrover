import { describe, expect, it } from "vitest";
import { distanceToPolyline, indexLine } from "../../src/conditions/geo";
import { incidentsNearRoute } from "../../src/conditions/tomtom";

function road(n: number) {
  const line = [];
  for (let i = 0; i < n; i += 1) line.push({ lat: 26.3 + i * 0.0006, lon: -80.1 + Math.sin(i / 300) * 0.05 });
  return line;
}

describe("road line index", () => {
  it("matches the full scan for points near the road and ignores far ones", () => {
    const line = road(4000);
    const index = indexLine(line);
    let seed = 3;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 300; i += 1) {
      const base = line[Math.floor(rand() * line.length)];
      const point = { lat: base.lat + (rand() - 0.5) * 0.04, lon: base.lon + (rand() - 0.5) * 0.04 };
      const full = distanceToPolyline(point, line);
      const fast = index.within(point, 1);
      if (full <= 1) expect(fast).toBeCloseTo(full, 9);
      else expect(fast).toBe(Infinity);
    }
  });

  it("checks hundreds of incidents against a long dense route quickly", () => {
    const line = road(30000);
    const incidents = [];
    for (let i = 0; i < 400; i += 1) {
      const lat = 26.3 + (i / 400) * 18;
      incidents.push({ geometry: { type: "LineString", coordinates: [[-80.1, lat], [-80.05, lat + 0.03]] }, properties: { id: `i${i}` } });
    }
    const start = performance.now();
    incidentsNearRoute({ incidents }, line);
    // The old full scan took well over a minute here.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
