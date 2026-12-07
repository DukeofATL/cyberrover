import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip } from "../src/engine";
import { BRODY_STRETCH_MIN, daySchedule, plannedAbsAtMile } from "../src/rover/schedule";
import { activeDay, gapWords, readTrack } from "../src/rover/tracking";
import { appendLog, evrLine, readLog, removeLog } from "../src/rover/log";

const plan = planTrip(APP_DEFAULTS);

describe("family schedule", () => {
  it("ends every day at the engine's own arrival time", () => {
    for (const id of DAY_ORDER) {
      const schedule = daySchedule(plan, APP_DEFAULTS, id);
      const day = plan.days.find((d) => d.id === id)!;
      const last = schedule.stops[schedule.stops.length - 1];
      expect(last.arriveAbs).toBeCloseTo(day.arriveAbs.likely, 3);
      expect(schedule.stops[0].arriveAbs).toBeCloseTo(day.departAbs, 6);
    }
  });

  it("puts the Florence work block on Thursday and feeds Brody only at stops", () => {
    const thu = daySchedule(plan, APP_DEFAULTS, "THU");
    const work = thu.stops.find((stop) => stop.kind === "work");
    expect(work?.name).toMatch(/Florence/);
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
      expect(flagged).toBe(schedule.longestStretch > BRODY_STRETCH_MIN);
    }
  });

  it("never names a Bronx charger on the default bypass", () => {
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    expect(fri.stops.map((s) => s.name).join(" ")).not.toMatch(/Bronx/);
    expect(fri.line.length).toBe(3);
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
    const bridge = fri.line[1];
    const at = plannedAbsAtMile(fri, fri.lineMiles[1]);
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
    expect(evrLine(after[0])).toMatch(/ARRIVE FLORENCE 41%$/);
    expect(removeLog(after[0].id, storage)).toHaveLength(0);
  });
});

describe("stop count follows the engine", () => {
  it("adds an unnamed stop when the bypass drops a named one", () => {
    for (const id of DAY_ORDER) {
      const day = plan.days.find((d) => d.id === id)!;
      const schedule = daySchedule(plan, APP_DEFAULTS, id);
      const charges = schedule.stops.filter((stop) => stop.kind === "charge").length;
      expect(charges).toBe(day.chargeStopCount - (id === "THU" ? 1 : 0));
    }
    const fri = daySchedule(plan, APP_DEFAULTS, "FRI");
    expect(fri.stops.some((stop) => /Tesla picks/.test(stop.name))).toBe(true);
  });
});

describe("Thursday LIVE window", () => {
  it("keeps the truck at Florence until LIVE ends and folds food and the throw into it", () => {
    const thu = plan.days.find((d) => d.id === "THU")!;
    const schedule = daySchedule(plan, APP_DEFAULTS, "THU");
    const work = schedule.stops.find((stop) => stop.kind === "work")!;
    const threePm = 1440 + 15 * 60;
    expect(work.departAbs).toBeCloseTo(Math.max(threePm, work.arriveAbs + thu.florenceChargeMinutes), 3);
    expect(work.food && work.field).toBe(true);
    expect(thu.workArrive!.abs).toBeLessThan(1440 + 13 * 60);
  });

  it("fails the day when Florence comes after 1:00 PM", () => {
    const late = planTrip({ ...APP_DEFAULTS, departures: { ...APP_DEFAULTS.departures, THU: "10:00" } });
    const thu = late.days.find((d) => d.id === "THU")!;
    expect(thu.flags.some((f) => f.id === "THU-live-late" && f.severity === "fail")).toBe(true);
  });
});
