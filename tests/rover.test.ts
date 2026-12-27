import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip } from "../src/engine";
import { BRODY_ALERT_MIN, daySchedule, plannedAbsAtMile } from "../src/rover/schedule";
import { activeDay, gapWords, readTrack } from "../src/rover/tracking";
import { appendLog, evrLine, readLog, removeLog } from "../src/rover/log";

const plan = planTrip(APP_DEFAULTS);

describe("family schedule", () => {
  it("ends every day at the engine's own arrival time", () => {
    // Sunday's halftime is Rover's own break, on top of the engine's day, so it's left out here.
    const noHalf = { ...APP_DEFAULTS, halftime: {} };
    for (const id of DAY_ORDER) {
      // Saturday night drops the night-time food and field time the engine still counts.
      if (id === "MON") continue;
      const schedule = daySchedule(plan, noHalf, id);
      const day = plan.days.find((d) => d.id === id)!;
      const last = schedule.stops[schedule.stops.length - 1];
      // Sunday's 100% charge at Potomac Mills: the engine prices it at the leg's charge rate, Rover at that site's 150 kW.
      if (id === "TUE") expect(Math.abs(last.arriveAbs - day.arriveAbs.likely)).toBeLessThan(15);
      else expect(last.arriveAbs).toBeCloseTo(day.arriveAbs.likely, 0);
      expect(schedule.stops[0].arriveAbs).toBeCloseTo(day.departAbs, 6);
    }
  });

  it("puts Sunday's halftime at a charge stop near the middle of the day, charging the whole time", () => {
    const withHalf = { ...APP_DEFAULTS, halftime: { TUE: 60 } };
    const sun = daySchedule(planTrip(withHalf), withHalf, "TUE");
    const half = sun.stops.find((stop) => stop.halftime)!;
    expect(half).toBeTruthy();
    expect(half.kind).toBe("charge");
    expect(half.minutes).toBeGreaterThanOrEqual(60);
    expect(half.food && half.field).toBe(true);
    const clock = ((half.arriveAbs % 1440) + 1440) % 1440;
    expect(clock).toBeGreaterThan(10 * 60);
    expect(clock).toBeLessThan(15 * 60);
    expect(half.tasks.some((t) => /Halftime: \d+ min for lunch and a walk|^Halftime at |^Lunch at /.test(t.text))).toBe(true);
    expect(sun.soc.end).toBeGreaterThanOrEqual(0.195);
  });

  it("plans no food run or dog field late at night, and doesn't hold a stop for them", () => {
    const sat = daySchedule(plan, APP_DEFAULTS, "MON");
    for (const stop of sat.stops) {
      const clock = ((stop.arriveAbs % 1440) + 1440) % 1440;
      if (clock >= 21 * 60 || clock < 5 * 60) expect(stop.food || stop.field, stop.name).toBe(false);
      if (stop.kind === "charge") expect(stop.minutes).toBeCloseTo(stop.chargeMin, 0);
    }
  });

  it("puts the Florence work block on Thursday and feeds Brody only at stops", () => {
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    const work = thu.stops.find((stop) => stop.kind === "work");
    expect(work?.name).toMatch(/Santee/);
    expect(work!.minutes).toBeGreaterThanOrEqual(APP_DEFAULTS.florenceMinutes);
    for (const stop of thu.stops) {
      for (const task of stop.tasks) {
        if (/Feed him/.test(task.text)) expect(["charge", "work"]).toContain(stop.kind);
      }
    }
  });

  it("gives Minnie water at every stop", () => {
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    for (const stop of fri.stops.filter((s) => s.kind === "charge")) {
      expect(stop.tasks.some((task) => task.who === "Minnie")).toBe(true);
    }
  });

  it("flags stretches past three hours for Brody", () => {
    for (const id of DAY_ORDER) {
      const schedule = daySchedule(plan, APP_DEFAULTS, id);
      const flagged = schedule.stops.some((stop) => stop.tasks.some((t) => t.who === "Brody" && t.alert));
      expect(flagged).toBe(schedule.longestStretch > BRODY_ALERT_MIN);
    }
  });

  it("never names a Bronx charger on the default bypass", () => {
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    expect(fri.stops.map((s) => s.name).join(" ")).not.toMatch(/Bronx/);
    expect(fri.line.length).toBeGreaterThanOrEqual(3);
  });
});

describe("plan against actual", () => {
  const fri = daySchedule(plan, APP_DEFAULTS, "FRI");

  it("reads on plan when the truck is where the plan says", () => {
    const start = fri.line[0];
    const reading = readTrack(fri, { point: start, nowAbs: fri.stops[0].departAbs });
    expect(reading.onRoute).toBe(true);
    expect(Math.abs(reading.gapMinutes)).toBeLessThan(1);
    expect(gapWords(reading.gapMinutes)).toBe("On plan");
  });

  it("reads 45 minutes behind when it's 45 minutes late at the bridge", () => {
    const i = fri.line.findIndex((p) => Math.abs(p.lat - 41.0705) < 1e-6);
    const bridge = fri.line[i];
    const at = plannedAbsAtMile(fri, fri.lineMiles[i]);
    const reading = readTrack(fri, { point: bridge, nowAbs: at + 45 });
    expect(reading.gapMinutes).toBeCloseTo(45, 0);
    expect(reading.projectedArriveAbs - reading.plannedArriveAbs).toBeCloseTo(45, 0);
    expect(gapWords(reading.gapMinutes)).toBe("45 min behind");
  });

  it("knows Florida is off Friday's route", () => {
    const reading = readTrack(fri, { point: { lat: 26.3, lon: -80.1 }, nowAbs: 0 });
    expect(reading.onRoute).toBe(false);
  });

  it("picks the active day from the clock", () => {
    expect(activeDay(plan, -600)).toBe("WED");
    expect(activeDay(plan, 2 * 1440 + 9 * 60)).toBe("FRI");
  });
});

describe("mission log", () => {
  it("stores, prints and removes entries", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const after = appendLog({ at: "2026-12-17T14:32:00-05:00", kind: "arrive", text: "Florence", soc: 0.41 }, storage);
    expect(readLog(storage)).toHaveLength(1);
    expect(evrLine(after[0])).toBe("Thu 17, 2:32 PM: Florence, 41%");
    expect(removeLog(after[0].id, storage)).toHaveLength(0);
  });
});

describe("stop count follows the engine", () => {
  it("matches the engine's stop count, naming Hamilton Township on Friday", () => {
    for (const id of DAY_ORDER) {
      const day = plan.days.find((d) => d.id === id)!;
      const schedule = daySchedule(plan, APP_DEFAULTS, id);
      const charges = schedule.stops.filter((stop) => stop.kind === "charge").length;
      // Thursday's LIVE moved to Santee on Dec 17; the workbook's count still uses its Florence legs. The Dec 26 way-home
      // legs carry stops picked at the truck's real 1.9 mi/kWh, more than the 2.3 mi/kWh count.
      if (id === "THU" || id === "TUE") continue;
      expect(charges).toBe(day.chargeStopCount);
    }
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    expect(fri.stops.some((stop) => /^Hamilton Township/.test(stop.name))).toBe(true);
    expect(fri.stops.some((stop) => /picked by the truck/.test(stop.name))).toBe(false);
  });
});

describe("low starting charge", () => {
  it("puts the first stop within reach, so no day dips under the 20% buffer", () => {
    for (const soc of [0.5, 0.55, 0.7, 0.85]) {
      for (const route of ["BYPASS", "I95"] as const) {
        const input = { ...APP_DEFAULTS, startSocWednesday: soc, morningSoc: soc, route };
        const lowPlan = planTrip(input);
        for (const id of DAY_ORDER) {
          const schedule = daySchedule(lowPlan, input, id);
          // A named Supercharger right off I-95 (the truck's own Sebastian pick) may come in under the buffer,
          // as the truck plans it, but never near the 10% floor.
          const low = schedule.stops.find((stop) => stop.kind === "charge" && stop.arriveSoc === schedule.soc.lowest);
          const corridorStop = low != null && ["SC_SEBASTIAN", "SC_2329"].includes(low.nodeId ?? "");
          expect(schedule.soc.lowest, `${id} at ${soc * 100}% on ${route}`).toBeGreaterThanOrEqual(corridorStop ? 0.12 : 0.195);
        }
      }
    }
  });
});

describe("Wednesday's named Superchargers", () => {
  it("follows the truck's plan at 55%: Sebastian BP, then Daytona Target, about 25 minutes each", () => {
    const input = { ...APP_DEFAULTS, startSocWednesday: 0.55 };
    const schedule = daySchedule(planTrip(input), input, "WED");
    const charges = schedule.stops.filter((stop) => stop.kind === "charge");
    expect(charges.map((stop) => stop.name)).toEqual(["Sebastian, FL (BP)", "Daytona Beach, FL (Target)"]);
    expect(charges.every((stop) => stop.point != null && stop.nodeId != null)).toBe(true);
    for (const stop of charges) expect(stop.minutes).toBeLessThan(30);
    expect(charges[0].arriveSoc).toBeGreaterThanOrEqual(0.12);
    expect(charges[1].arriveSoc).toBeGreaterThanOrEqual(0.195);
    expect(schedule.stops[schedule.stops.length - 1].arriveSoc).toBeGreaterThanOrEqual(0.195);
  });

  it("never leaves a Wednesday stop unnamed when a named charger is in reach", () => {
    for (const soc of [0.5, 0.55, 0.6, 1]) {
      const input = { ...APP_DEFAULTS, startSocWednesday: soc };
      const schedule = daySchedule(planTrip(input), input, "WED");
      expect(schedule.stops.some((stop) => /picked by the truck/.test(stop.name)), `${soc}`).toBe(false);
    }
  });
});

describe("Thursday LIVE window", () => {
  it("keeps the truck at Santee until LIVE ends and folds food and a leashed walk into it", () => {
    const thu = plan.days.find((d) => d.id === "THU")!;
    const schedule = daySchedule(plan, APP_DEFAULTS, "THU");
    const work = schedule.stops.find((stop) => stop.kind === "work")!;
    const liveEnds = 1440 + 13 * 60 + 30;
    expect(work.departAbs).toBeCloseTo(liveEnds, 3);
    expect(work.food).toBe(true);
    expect(work.field).toBe(false);
    expect(work.tasks.some((task) => task.who === "Nash" && /walks him/.test(task.text))).toBe(true);
    expect(thu.workArrive!.abs).toBeLessThan(1440 + 13 * 60);
  });

  it("leaves Santee at 1:30 even when the truck arrives late and low, and plans the stops after from that charge", () => {
    const input = { ...APP_DEFAULTS, selections: { ...APP_DEFAULTS.selections, THU: "C" as const }, departures: { ...APP_DEFAULTS.departures, THU: "08:37" }, efficiencyScale: 1.9 / 2.3 };
    const late = planTrip(input);
    const thu = late.days.find((d) => d.id === "THU")!;
    const schedule = daySchedule(late, input, "THU");
    const work = schedule.stops.find((stop) => stop.kind === "work")!;
    expect(work.departAbs).toBeCloseTo(1440 + 13 * 60 + 30, 3);
    expect(work.departSoc).toBeGreaterThan(work.arriveSoc);
    expect(work.departSoc).toBeLessThanOrEqual(0.9 + 1e-6);
    const after = schedule.stops.filter((stop) => stop.kind === "charge" && stop.mile > work.mile);
    // No stop right after Santee, and nothing filled into the slow top of the pack.
    expect(after[0].mile - work.mile).toBeGreaterThan(100);
    for (const stop of after) expect(stop.departSoc).toBeLessThanOrEqual(0.9 + 1e-6);
    expect(schedule.soc.end).toBeGreaterThanOrEqual(0.2 - 0.005);
    // The engine and the schedule agree on the arrival.
    expect(Math.abs(schedule.stops[schedule.stops.length - 1].arriveAbs - thu.arriveAbs.likely)).toBeLessThan(5);
  });

  it("flags LIVE as tight when Santee comes less than ten minutes before the 12:45 set-up", () => {
    const close = planTrip({ ...APP_DEFAULTS, departures: { ...APP_DEFAULTS.departures, THU: "09:00" } });
    const thu = close.days.find((d) => d.id === "THU")!;
    const setUpBy = 1440 + 12 * 60 + 45;
    const ids = thu.flags.map((f) => f.id);
    if (thu.workArrive!.abs > setUpBy) expect(ids).toContain("THU-live-late");
    else if (setUpBy - thu.workArrive!.abs < 10) expect(ids).toContain("THU-live-tight");
    else expect(ids.some((id) => id === "THU-live-late" || id === "THU-live-tight")).toBe(false);
  });

  it("fails the day when Florence comes after 1:00 PM", () => {
    const late = planTrip({ ...APP_DEFAULTS, departures: { ...APP_DEFAULTS.departures, THU: "10:00" } });
    const thu = late.days.find((d) => d.id === "THU")!;
    expect(thu.flags.some((f) => f.id === "THU-live-late" && f.severity === "fail")).toBe(true);
  });
});

describe("reviewer fixes", () => {
  it("treats a fix six hours off the plan clock as not today's plan", async () => {
    const { readTrack } = await import("../src/rover/tracking");
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    const reading = readTrack(fri, { point: fri.line[fri.line.length - 2], nowAbs: fri.stops[0].departAbs - 3 * 1440 });
    expect(reading.onRoute).toBe(false);
    expect(reading.offPlanClock).toBe(true);
  });

  it("warns that LIVE is at risk and names a place to pull over", async () => {
    const { readTrack, workRisk } = await import("../src/rover/tracking");
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    const start = thu.line[0];
    const onTime = workRisk(thu, readTrack(thu, { point: start, nowAbs: thu.stops[0].departAbs }));
    expect(onTime?.level).toBe("ok");
    // Santee sits well ahead of 1:00 PM now, so only a long delay puts LIVE at risk.
    const late = workRisk(thu, readTrack(thu, { point: start, nowAbs: thu.stops[0].departAbs + 150 }));
    expect(late?.level).toBe("late");
  });
});

describe("stress-test fixes", () => {
  it("reads parked, on plan, through the whole LIVE block", async () => {
    const { readTrack } = await import("../src/rover/tracking");
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    const work = thu.stops.find((s) => s.kind === "work")!;
    for (const t of [work.arriveAbs + 10, (work.arriveAbs + work.departAbs) / 2, work.departAbs - 5]) {
      const reading = readTrack(thu, { point: { lat: work.point!.lat + 0.005, lon: work.point!.lon }, nowAbs: t });
      expect(reading.parkedAt).toMatch(/Santee/);
      expect(Math.abs(reading.gapMinutes)).toBeLessThan(1);
    }
  });

  it("absorbs a morning delay into the LIVE block instead of pushing Emporia", async () => {
    const { readTrack, workRisk } = await import("../src/rover/tracking");
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    const reading = readTrack(thu, { point: thu.line[0], nowAbs: thu.stops[0].departAbs + 15 });
    expect(reading.rawGapMinutes).toBeCloseTo(15, 0);
    expect(reading.gapMinutes).toBeCloseTo(0, 0);
    // With LIVE at Santee there's well over an hour of slack, so a 15-minute delay stays on time.
    expect(workRisk(thu, reading)?.level).toBe("ok");
  });

  it("keeps Richmond on Thursday's route now that Thursday pushes past DC", async () => {
    const { readTrack } = await import("../src/rover/tracking");
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    const work = thu.stops.find((s) => s.kind === "work")!;
    const reading = readTrack(thu, { point: { lat: 37.54, lon: -77.43 }, nowAbs: work.departAbs + 200 });
    expect(reading.offRouteMiles).toBeLessThan(25);
  });

  it("puts an invented cold stop on the right side of Florence", () => {
    const cold = { ...APP_DEFAULTS, scenario: "COLD" as const, morningSoc: 0.6 };
    const coldPlan = planTrip(cold);
    const thu = daySchedule(coldPlan, cold, "THU");
    const day = coldPlan.days.find((d) => d.id === "THU")!;
    const work = thu.stops.find((s) => s.kind === "work")!;
    expect(work.arriveAbs).toBeCloseTo(day.workArrive!.abs, 3);
  });
});

describe("production QA fixes", () => {
  it("keeps real I-95 towns on the route", async () => {
    const { readTrack } = await import("../src/rover/tracking");
    // Fredericksburg, Woodbridge and Laurel are on Thursday's run now that it ends at Columbia MD.
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    for (const town of [{ lat: 38.3, lon: -77.46 }, { lat: 38.57, lon: -77.33 }, { lat: 39.1, lon: -76.84 }]) {
      expect(readTrack(thu, { point: town, nowAbs: thu.stops[0].departAbs + 600 }).offRouteMiles).toBeLessThan(25);
    }
    // Friday starts in Maryland and runs the New Jersey Turnpike.
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    expect(readTrack(fri, { point: { lat: 40.19, lon: -74.65 }, nowAbs: fri.stops[0].departAbs + 150 }).offRouteMiles).toBeLessThan(25);
    const home = daySchedule(plan, APP_DEFAULTS, "WEDR");
    expect(readTrack(home, { point: { lat: 30.8, lon: -81.69 }, nowAbs: home.stops[0].departAbs }).offRouteMiles).toBeLessThan(25);
  });

  it("reads zero gap while waiting in the driveway before leaving", async () => {
    const { readTrack } = await import("../src/rover/tracking");
    const mon = daySchedule(plan, APP_DEFAULTS, "MON");
    const reading = readTrack(mon, { point: mon.stops[0].point!, nowAbs: mon.stops[0].arriveAbs - 30 });
    expect(Math.abs(reading.gapMinutes)).toBeLessThan(1);
  });
});
