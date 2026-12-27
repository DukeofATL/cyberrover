import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { tripInstant } from "../src/conditions/time";
import { formatClock } from "../src/engine/format";
import { dayRecap, gapPhrase, recapText } from "../src/rover/recap";
import type { LogEntry } from "../src/rover/log";

const plan = planTrip(APP_DEFAULTS);
const schedule = daySchedule(plan, APP_DEFAULTS, "WED");
const last = schedule.stops[schedule.stops.length - 1];
const leave = schedule.day.departAbs;
const entry = (abs: number, kind: LogEntry["kind"], text: string, over: Partial<LogEntry> = {}): LogEntry => ({
  id: `${abs}`,
  at: tripInstant(abs).toISOString(),
  kind,
  text,
  ...over,
});

describe("day recap", () => {
  it("waits for the arrival to be logged", () => {
    expect(dayRecap(schedule, [entry(leave, "depart", "departed home")])).toBeNull();
  });

  it("measures time, miles, charge and stops against the plan", () => {
    const log = [
      entry(leave + 12, "depart", "departed home", { odoMi: 4100 }),
      entry(leave + 200, "charge", "plugged in Daytona"),
      entry(leave + 230, "charge", "unplugged Daytona"),
      entry(last.arriveAbs + 25, "arrive", "arrived North Jacksonville", { soc: 0.31, odoMi: 4100 + schedule.totalMiles + 4 }),
      entry(last.arriveAbs + 3 * 1440, "arrive", "arrived somewhere else"),
    ];
    const r = dayRecap(schedule, log)!;
    expect(r.arriveGap).toBe(25);
    expect(r.miles).toBe(Math.round(schedule.totalMiles + 4));
    expect(r.charges).toBe(1);
    expect(r.arrivePct).toBe(31);
    expect(r.roadMinutes).toBe(Math.round(last.arriveAbs + 25 - leave - 12));
    const text = recapText(r, "North Jacksonville", formatClock);
    expect(text).toContain("25 min behind plan");
    expect(text).toContain("one charge stop");
    expect(text).toContain("pulled in at 31%");
  });

  it("words the gap", () => {
    expect(gapPhrase(8)).toBe("on plan");
    expect(gapPhrase(-20)).toBe("20 min ahead of plan");
    expect(gapPhrase(95)).toBe("1h 35m behind plan");
  });
});
