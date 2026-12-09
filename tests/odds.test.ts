import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, optionOdds, pertDraw, tripOdds } from "../src/engine";

describe("odds engine", () => {
  it("draws PERT times inside the window with the right mean", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const range = { best: 400, likely: 480, worst: 680 };
    let sum = 0;
    for (let i = 0; i < 20000; i += 1) {
      const draw = pertDraw(range, rand);
      expect(draw).toBeGreaterThanOrEqual(400);
      expect(draw).toBeLessThanOrEqual(680);
      sum += draw;
    }
    expect(sum / 20000).toBeCloseTo((400 + 4 * 480 + 680) / 6, -0.5);
  });

  it("gives the same odds for the same plan", () => {
    expect(tripOdds(APP_DEFAULTS, 300)).toEqual(tripOdds(APP_DEFAULTS, 300));
  });

  it("keeps every share between 0 and 1 and orders the Friday locks", () => {
    const odds = tripOdds(APP_DEFAULTS, 400);
    const fri = odds.days.FRI;
    expect(fri.bySoftLock!).toBeLessThanOrEqual(fri.byHardLock!);
    for (const day of Object.values(odds.days)) {
      expect(day.underLimit).toBeGreaterThanOrEqual(0);
      expect(day.underLimit).toBeLessThanOrEqual(1);
    }
    expect(odds.northbound).toBeLessThanOrEqual(Math.min(odds.days.WED.underLimit, odds.days.THU.underLimit, odds.days.FRI.underLimit));
  });

  it("ranks the shorter Wednesday stop as more likely to hold Wednesday", () => {
    const opts = optionOdds(APP_DEFAULTS, "WED", 300);
    expect(opts.C.days.WED.underLimit).toBeGreaterThanOrEqual(opts.A.days.WED.underLimit);
  });
});

describe("pert draw guards", () => {
  it("returns a time inside the range even when likely sits outside it", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 50; i += 1) {
      const v = pertDraw({ best: 100, likely: 40, worst: 200 }, rand);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(100);
      expect(v).toBeLessThanOrEqual(200);
    }
  });
});
