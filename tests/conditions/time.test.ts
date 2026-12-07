import { describe, expect, it } from "vitest";
import { formatOffsetISO, tripInstant, zonedHourKey, zonedTime } from "../../src/conditions/time";

describe("America/New_York clocks", () => {
  it("places 5:00 PM on Dec 16 at UTC-5", () => {
    expect(formatOffsetISO(zonedTime(2026, 12, 16, 17, 0))).toBe("2026-12-16T17:00:00-05:00");
    expect(formatOffsetISO(tripInstant(17 * 60))).toBe("2026-12-16T17:00:00-05:00");
  });

  it("maps Monday's engine minutes onto Dec 28", () => {
    expect(formatOffsetISO(tripInstant(12 * 1440 + 8 * 60))).toBe("2026-12-28T08:00:00-05:00");
  });

  it("labels hours the way Open-Meteo does", () => {
    expect(zonedHourKey(tripInstant(17 * 60))).toBe("2026-12-16T17:00");
  });
});
