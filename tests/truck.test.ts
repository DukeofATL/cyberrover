import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { captureFromHash, validBase, type TruckReading } from "../src/truck/client";
import { chargeAhead, freshReading, truckLine } from "../src/truck/charge";
import { siteAt, stallWords, stallsWorthAsking } from "../src/truck/stalls";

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

describe("stall check", () => {
  const site = (over = {}) => ({ name: "Jacksonville, FL", lat: 30.4, lon: -81.62, distanceMi: 6, open: 8, total: 12, closed: false, ...over });
  const stop = { lat: 30.405, lon: -81.625 };

  it("matches the planned stop to the Supercharger beside it, and nothing farther than a mile and a half", () => {
    const far = site({ name: "Downtown", lat: 30.33, lon: -81.66 });
    expect(siteAt([far, site()], stop)?.name).toBe("Jacksonville, FL");
    expect(siteAt([far], stop)).toBeNull();
  });

  it("words the count, and warns when the site is nearly full or closed", () => {
    expect(stallWords(site())).toEqual({ text: "8 of 12 stalls open", tone: "live" });
    expect(stallWords(site({ open: 1 }))).toEqual({ text: "1 of 12 stalls open", tone: "watch" });
    expect(stallWords(site({ open: 0 }))).toEqual({ text: "All 12 stalls busy", tone: "watch" });
    expect(stallWords(site({ closed: true }))?.text).toBe("Site closed");
    expect(stallWords(site({ open: null }))).toBeNull();
  });

  it("asks only while the truck is awake and within 30 miles", () => {
    expect(stallsWorthAsking(reading({ lat: 30.2, lon: -81.6 }), stop)).toBe(true);
    expect(stallsWorthAsking(reading({ lat: 29.21, lon: -81.1 }), stop)).toBe(false);
    expect(stallsWorthAsking(reading({ state: "asleep", lat: 30.2, lon: -81.6 }), stop)).toBe(false);
    expect(stallsWorthAsking(reading({ lat: 30.2, lon: -81.6 }), null)).toBe(false);
  });
});
