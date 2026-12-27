import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, formatHours, formatHoursUnit, planTrip, socBand, traceSoc } from "../src/engine";
import { chargeMinutes } from "../src/engine/soc";
import { PACK_KWH, SOC_FLOOR, SOC_MAX, SOC_TARGET } from "../src/engine/model";
import { daySchedule } from "../src/rover/schedule";

const eff = 2.3;

describe("charge along the day", () => {
  it("drives one stop to the buffer: Wednesday's Palm Coast shape", () => {
    const trace = traceSoc({
      startSoc: 1,
      legs: [{ endMile: 317.8, eff }],
      totalMiles: 317.8,
      stops: [{ mile: 240, kind: "charge", minutes: 47 }],
    });
    expect(trace.stops[0].arrive).toBeCloseTo(1 - 240 / eff / PACK_KWH, 6);
    expect(trace.stops[0].depart).toBeCloseTo(SOC_TARGET + 77.8 / eff / PACK_KWH, 6);
    expect(trace.end).toBeCloseTo(SOC_TARGET, 6);
    expect(trace.lowestIndex).toBe(0);
    expect(Math.round(trace.lowest * 100)).toBe(15);
  });

  it("fills to the cap at a stop followed by another, and to the buffer at the last", () => {
    const trace = traceSoc({
      startSoc: 0.9,
      legs: [{ endMile: 494.5, eff }],
      totalMiles: 494.5,
      stops: [
        { mile: 223.7, kind: "charge", minutes: 78 },
        { mile: 359.1, kind: "charge", minutes: 33 },
      ],
    });
    expect(trace.stops[0].depart).toBe(SOC_MAX);
    expect(trace.stops[1].arrive).toBeCloseTo(SOC_MAX - 135.4 / eff / PACK_KWH, 6);
    expect(trace.end).toBeCloseTo(SOC_TARGET, 6);
  });

  it("adds nothing at a stop the plan gives no charge time", () => {
    const trace = traceSoc({
      startSoc: 0.9,
      legs: [{ endMile: 200, eff }],
      totalMiles: 200,
      stops: [{ mile: 100, kind: "charge", minutes: 0 }],
    });
    expect(trace.stops[0].depart).toBe(trace.stops[0].arrive);
    expect(trace.end).toBeCloseTo(0.9 - 200 / eff / PACK_KWH, 6);
  });

  it("charges through the work block for the stretch after it, and to the buffer before it", () => {
    const trace = traceSoc({
      startSoc: 0.9,
      legs: [
        { endMile: 292.7, eff },
        { endMile: 524.7, eff: 2.0 },
      ],
      totalMiles: 524.7,
      stops: [
        { mile: 208.7, kind: "charge", minutes: 23 },
        { mile: 292.7, kind: "work", minutes: 136 },
        { mile: 453, kind: "charge", minutes: 17 },
      ],
    });
    // The first stop charges to reach Florence at the buffer. Florence fills past the cap here, because
    // 160 cold miles to the next stop need 65% on top of the 20% buffer.
    expect(trace.stops[1].arrive).toBeCloseTo(SOC_TARGET, 6);
    expect(trace.stops[1].depart).toBeCloseTo(SOC_TARGET + (453 - 292.7) / 2.0 / PACK_KWH, 6);
    // The second leg uses its own efficiency, and the next stop arrives at the buffer.
    expect(trace.stops[2].arrive).toBeCloseTo(SOC_TARGET, 6);
    expect(trace.end).toBeCloseTo(SOC_TARGET, 6);
  });

  it("names the band against the buffer and the floor", () => {
    expect(socBand(0.25)).toBe("ok");
    expect(socBand(0.15)).toBe("under-buffer");
    expect(socBand(0.099)).toBe("under-floor");
    expect(SOC_FLOOR).toBe(0.1);
  });
});

describe("schedule charge per stop", () => {
  const plan = planTrip(APP_DEFAULTS);
  const days = Object.fromEntries(DAY_ORDER.map((id) => [id, daySchedule(plan, APP_DEFAULTS, id)]));

  it("ends every default day where the engine does", () => {
    for (const id of DAY_ORDER) {
      // Sunday's halftime charges past the plan, so it can only end at or above the engine.
      if (id === "TUE") {
        expect(days[id].soc.end, id).toBeGreaterThanOrEqual(days[id].day.arrivalSoc - 0.005);
        continue;
      }
      expect(days[id].soc.end, id).toBeCloseTo(days[id].day.arrivalSoc, 6);
      const last = days[id].stops[days[id].stops.length - 1];
      expect(last.arriveSoc).toBeCloseTo(days[id].day.arrivalSoc, 6);
    }
  });

  it("puts Wednesday's charge at Daytona and keeps the day at the buffer", () => {
    const wed = days.WED;
    const daytona = wed.stops.find((stop) => stop.kind === "charge")!;
    expect(daytona.name).toMatch(/Daytona Beach/);
    expect(Math.round(daytona.arriveSoc * 100)).toBe(23);
    expect(socBand(wed.soc.lowest)).not.toBe("under-buffer");
    expect(wed.soc.start).toBe(1);
    expect(wed.soc.buffer).toBe(SOC_TARGET);
    expect(wed.soc.floor).toBe(SOC_FLOOR);
  });

  it("keeps every day at 20% or better with hotels at 100%", () => {
    for (const day of Object.values(days)) expect(day.soc.lowest).toBeGreaterThanOrEqual(SOC_TARGET - 0.005);
  });

  it("starts each day at the charge the plan leaves with", () => {
    expect(days.WED.stops[0].departSoc).toBe(APP_DEFAULTS.startSocWednesday);
    expect(days.THU.stops[0].departSoc).toBe(APP_DEFAULTS.morningSoc);
  });

  it("never charges past a full pack or loses charge while parked", () => {
    for (const id of DAY_ORDER) {
      for (const stop of days[id].stops.filter((s) => s.kind === "charge" || s.kind === "work")) {
        expect(stop.departSoc).toBeLessThanOrEqual(1 + 1e-9);
        expect(stop.departSoc).toBeGreaterThanOrEqual(stop.arriveSoc - 1e-9);
      }
    }
  });

  it("charges each stop for the stretch ahead, so every later stop and the hotel arrive at 20% or better", () => {
    for (const id of DAY_ORDER) {
      const middle = days[id].stops.filter((s) => s.kind === "charge" || s.kind === "work");
      for (const stop of [...middle.slice(1), days[id].stops[days[id].stops.length - 1]]) {
        expect(stop.arriveSoc, `${id} ${stop.name}`).toBeGreaterThanOrEqual(SOC_TARGET - 1e-6);
      }
    }
  });

  it("prices charging above 80% at the taper", () => {
    expect(chargeMinutes(0.2, 0.8, 140)).toBeCloseTo((0.6 * PACK_KWH * 60) / 140 + 5, 6);
    expect(chargeMinutes(0.8, 0.9, 140)).toBeCloseTo((0.1 * PACK_KWH * 60) / (140 * 0.35) + 5, 6);
    expect(chargeMinutes(0.5, 0.5, 140)).toBe(0);
  });
});

describe("hour format", () => {
  it("uses one decimal everywhere", () => {
    expect(formatHours(8.5266)).toBe("8.5");
    expect(formatHours(8.56)).toBe("8.6");
    expect(formatHours(8.44)).toBe("8.4");
    expect(formatHours(4.6)).toBe("4.6");
    expect(formatHours(7)).toBe("7.0");
    expect(formatHoursUnit(8.6)).toBe("8.6 h");
  });
});

describe("low-charge warning", () => {
  it("moves the first stop within reach when leaving under 100%", () => {
    // Leaving hotels at 90% used to reach the Wed 30 Daytona stop at 12%.
    const plan = planTrip({ ...APP_DEFAULTS, morningSoc: 0.9 });
    const day = plan.days.find((d) => d.id === "WEDR")!;
    expect(day.minSoc).toBeGreaterThanOrEqual(SOC_TARGET - 1e-4);
    expect(day.flags.find((f) => f.id === "WEDR-soc")).toBeUndefined();
  });

  it("catches a dip at a stop, not only the hotel arrival, and names the stop", () => {
    // A stretch too long even from a full charge: Daytona to Lantana at 1.8 miles per kWh.
    const input = { ...APP_DEFAULTS, legEfficiency: { "TUE_B>ORIGIN": 1.8 } };
    const day = planTrip(input).days.find((d) => d.id === "WEDR")!;
    expect(day.minSoc).toBeLessThan(SOC_TARGET);
    expect(day.minSocAt).toContain("Lantana");
    const flag = day.flags.find((f) => f.id === "WEDR-soc");
    expect(flag?.title).toBe("Dips under 20%");
    expect(flag?.consequence).toMatch(/^Reaches Lantana, FL at 10%/);
  });
});
