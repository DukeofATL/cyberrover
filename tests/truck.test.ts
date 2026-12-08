import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { captureFromHash, validBase, type TruckReading } from "../src/truck/client";
import { chargeAhead, freshReading, truckLine } from "../src/truck/charge";

const reading = (over: Partial<TruckReading> = {}): TruckReading => ({
  state: "online",
  at: Date.now(),
  soc: 64,
  rangeMi: 201.4,
  chargeLimit: 80,
  charging: "Disconnected",
  chargerKw: 0,
  minutesToLimit: 0,
  lat: 33.75,
  lon: -84.39,
  heading: 0,
  speedMph: 68,
  shift: "D",
  odometerMi: 4120,
  outsideF: 50,
  name: "Nash",
  ...over,
});

describe("phone link", () => {
  it("reads the backend and code from the address", () => {
    const hash = `#truck=${encodeURIComponent("https://rover-backend.nate.workers.dev|abcDEF123_-xyz789")}`;
    expect(captureFromHash({ hash }, false)).toEqual({ base: "https://rover-backend.nate.workers.dev", code: "abcDEF123_-xyz789" });
  });

  it("refuses links that aren't https or carry a path", () => {
    expect(captureFromHash({ hash: `#truck=${encodeURIComponent("http://x.workers.dev|abcdefghijkl")}` }, false)).toBeNull();
    expect(captureFromHash({ hash: `#truck=${encodeURIComponent("https://x.dev/evil|abcdefghijkl")}` }, false)).toBeNull();
    expect(captureFromHash({ hash: "#truck=garbage" }, false)).toBeNull();
    expect(captureFromHash({ hash: "" }, false)).toBeNull();
    expect(validBase("https://user:pw@x.dev")).toBe(false);
  });
});

describe("truck reading", () => {
  it("says what the truck is doing in one line", () => {
    expect(truckLine(reading())).toBe("64% · 201 mi rated · 68 mph");
    expect(truckLine(reading({ charging: "Charging", chargerKw: 152.4, minutesToLimit: 22, shift: "P" }))).toBe(
      "64% · 201 mi rated · charging 152 kW, 22 min to 80%",
    );
    expect(truckLine(reading({ charging: "Charging", chargerKw: 1.2, minutesToLimit: 1255, shift: "P" }))).toBe(
      "64% · 201 mi rated · charging 1 kW, about 21 hr to 80%",
    );
    expect(truckLine(reading({ state: "asleep", shift: null }))).toBe("64% · 201 mi rated · asleep");
  });

  it("treats readings over ten minutes old as stale", () => {
    expect(freshReading(reading())).toBe(true);
    expect(freshReading(reading({ at: Date.now() - 11 * 60_000 }))).toBe(false);
    expect(freshReading(null)).toBe(false);
  });

  it("estimates charge at the next charge stop with Rover's efficiency", () => {
    const plan = planTrip(APP_DEFAULTS);
    const schedule = daySchedule(plan, APP_DEFAULTS, "WED");
    const stop = schedule.stops.find((s) => s.kind === "charge" || s.kind === "work");
    if (!stop) return; // a day with no stop has nothing to estimate
    const ahead = chargeAhead(schedule, stop.mile - 115, 60, "BASE")!;
    expect(ahead.stop.id).toBe(stop.id);
    // 115 mi at 2.3 mi/kWh is 50 kWh, about 40.7% of 123 kWh.
    expect(ahead.arrivePct).toBe(19);
    expect(ahead.planPct).toBe(20);
    expect(chargeAhead(schedule, schedule.stops[schedule.stops.length - 1].mile, 60, "BASE")).toBeNull();
  });
});
