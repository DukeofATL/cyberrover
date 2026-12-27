import { describe, expect, it } from "vitest";
import engineRows from "./fixtures/engine.json";
import combos from "./fixtures/combos.json";
import returns from "./fixtures/return.json";
import { GOOGLE_RANGES, legRange } from "../src/engine/ranges";
import { SHEET_DEPARTURES, allLegs, type DayId, type DayPlan, type Letter, type PlanInput, type ScenarioId } from "../src/engine/model";
import { dayById, describeDelta, planTrip, withChoice } from "../src/engine/plan";

const rows = engineRows as Record<
  string,
  {
    miles: number;
    driveMin: number;
    stops: number;
    chargeMin: number;
    elapsedMin: number;
    driveH: number;
    arriveSoc: number;
    minSoc: number;
    departAbs: number;
    arriveAbs: number;
    limit: boolean;
    dark: boolean;
    lowSoc: boolean;
  }
>;

const comboRows = combos as Record<string, { status: string; flags: string }>;
const returnRows = returns as Record<string, { status: string; flags: string }>;

const LETTERS: Letter[] = ["A", "B", "C"];
const SCENARIOS: ScenarioId[] = ["BASE", "COLD", "DELAY"];

function close(actual: number, expected: number, tol: number, label: string) {
  const diff = Math.abs(actual - expected);
  if (diff > tol) {
    throw new Error(`${label}: got ${actual} expected ${expected} diff ${diff}`);
  }
}

function sheetInput(scenario: ScenarioId, wed: Letter, thu: Letter, mon: Letter = "A", tue: Letter = "B"): PlanInput {
  return {
    selections: { WED: wed, THU: thu, MON: mon, TUE: tue },
    departures: { ...SHEET_DEPARTURES },
    startSocWednesday: 1,
    morningSoc: 0.9,
    scenario,
    // The workbook cases apply one weather case to every day.
    coldDays: [],
    florenceMinutes: 90,
  };
}

function expectDay(day: DayPlan, key: string) {
  const row = rows[key];
  if (!row) throw new Error(`missing golden ${key}`);
  close(day.miles, row.miles, 0.05, `${key} miles`);
  close(day.driveMinutes.likely, row.driveMin, 0.05, `${key} driveMin`);
  close(day.chargeStopCount, row.stops, 0.01, `${key} stops`);
  close(day.enrouteChargeMinutes, row.chargeMin, 0.05, `${key} chargeMin`);
  close(day.elapsedMinutes, row.elapsedMin, 0.05, `${key} elapsed`);
  close(day.driveHours.likely, row.driveH, 0.002, `${key} driveH`);
  close(day.arrivalSoc, row.arriveSoc, 0.0005, `${key} arriveSoc`);
  close(day.minSoc, row.minSoc, 0.0005, `${key} minSoc`);
  // Dec 26: the drive home moved up two days (Sat 26 to Mon 28), so the workbook's return-day clock reads 2,880 minutes later.
  const moved = /\|(MON|TUE|WEDR)\|/.test(key) ? 2880 : 0;
  close(day.departAbs + moved, row.departAbs, 0.05, `${key} depart`);
  close(day.arriveAbs.likely + moved, row.arriveAbs, 0.05, `${key} arrive`);
  expect(day.driveHours.likely > 8.5, `${key} limit`).toBe(row.limit);
  expect(day.flags.some((flag) => flag.ruleId === "DAYLIGHT_FIELDS"), `${key} dark`).toBe(row.dark);
  expect(day.flags.some((flag) => flag.ruleId === "SOC_FLOOR"), `${key} soc`).toBe(row.lowSoc);
}

describe("stress-test golden cases", () => {
  for (const scenario of SCENARIOS) {
    for (const wed of LETTERS) {
      for (const thu of LETTERS) {
        it(`${scenario} Wed ${wed} × Thu ${thu}`, () => {
          const plan = planTrip(sheetInput(scenario, wed, thu));
          expectDay(dayById(plan, "WED"), `${scenario}|WED|${wed}`);
          expectDay(dayById(plan, "THU"), `${scenario}|THU|${wed}|${thu}`);
          expectDay(dayById(plan, "FRI"), `${scenario}|FRI|${wed}|${thu}`);
          const combo = comboRows[`${scenario}|${wed}|${thu}`];
          expect(plan.northboundStatus).toBe(combo.status);
          expect(plan.northboundFlagsShort).toBe(combo.flags);
        });
      }
    }
  }

  for (const mon of LETTERS) {
    for (const tue of LETTERS) {
      it(`return Mon ${mon} × Tue ${tue}`, () => {
        const plan = planTrip(sheetInput("BASE", "A", "B", mon, tue));
        expectDay(dayById(plan, "MON"), `BASE|MON|${mon}`);
        expectDay(dayById(plan, "TUE"), `BASE|TUE|${mon}|${tue}`);
        expectDay(dayById(plan, "WEDR"), `BASE|WEDR|${tue}`);
        const row = returnRows[`${mon}|${tue}`];
        expect(plan.returnStatus).toBe(row.status);
        expect(plan.returnFlagsShort).toBe(row.flags);
      });
    }
  }
});

describe("who clears the 8.5-hour driving limit", () => {
  it("only Wednesday A × Thursday B passes at baseline, cold, and a 1-hour delay", () => {
    for (const scenario of SCENARIOS) {
      for (const wed of LETTERS) {
        for (const thu of LETTERS) {
          const plan = planTrip(sheetInput(scenario, wed, thu));
          const passes = plan.northboundStatus !== "FAIL";
          expect(passes, `${scenario} ${wed}${thu} ${plan.northboundFlagsShort}`).toBe(wed === "A" && thu === "B");
          for (const id of ["WED", "THU", "FRI"] as DayId[]) {
            const over = dayById(plan, id).driveHours.likely > 8.5;
            if (wed === "A" && thu === "B") expect(over, id).toBe(false);
          }
        }
      }
    }
  });

  it("every Wednesday B or C combo fails the driving limit", () => {
    for (const scenario of SCENARIOS) {
      for (const wed of ["B", "C"] as const) {
        for (const thu of LETTERS) {
          const plan = planTrip(sheetInput(scenario, wed, thu));
          expect(plan.northboundStatus).toBe("FAIL");
          expect(plan.northboundFlagsShort).toMatch(/8\.5h:/);
        }
      }
    }
  });

  it("names the Thursday overrun in plain language", () => {
    const plan = planTrip(sheetInput("BASE", "B", "C"));
    const flag = dayById(plan, "THU").flags.find((item) => item.ruleId === "SOFT_LIMIT_8_5H");
    expect(flag?.severity).toBe("fail");
    expect(flag?.consequence).toMatch(/Thursday hits 9\.4 hours of driving/);
    expect(flag?.consequence).toMatch(/second hotel is too far/);
    expect(flag?.consequence).toMatch(/best .*, worst /);
  });
});

describe("drive-time ranges", () => {
  it("uses the Google windows on the named corridors and keeps the stress-test likely time", () => {
    const legs = new Map(allLegs().map((leg) => [leg.id, leg]));
    for (const [id, google] of Object.entries(GOOGLE_RANGES)) {
      const range = legRange(legs.get(id)!);
      expect(range.best).toBe(google.best);
      expect(range.worst).toBe(google.worst);
      expect(range.likely).toBeCloseTo(legs.get(id)!.base_minutes * 0.82, 6);
      expect(range.best).toBeLessThanOrEqual(range.likely);
      expect(range.worst).toBeGreaterThanOrEqual(range.likely);
    }
  });

  it("scales unnamed legs so the likely time stays inside the window", () => {
    for (const leg of allLegs()) {
      const range = legRange(leg);
      expect(range.best).toBeLessThanOrEqual(range.likely + 1e-6);
      expect(range.worst).toBeGreaterThanOrEqual(range.likely - 1e-6);
      expect(range.worst - range.best).toBeGreaterThan(0);
    }
  });
});

describe("live inputs", () => {
  it("a 1:00 PM Wednesday departure clears the after-dark dog stop on A × B", () => {
    const plan = planTrip({
      ...sheetInput("BASE", "A", "B"),
      departures: { ...SHEET_DEPARTURES, WED: "13:00" },
    });
    expect(plan.northboundStatus).toBe("PASS");
    expect(plan.northboundFlagsShort).toBe("");
    expect(dayById(plan, "WED").flags.some((flag) => flag.ruleId === "DAYLIGHT_FIELDS")).toBe(false);
  });

  it("a longer Florence block slips Thursday arrival without changing drive hours", () => {
    const base = planTrip(sheetInput("BASE", "A", "B"));
    const longer = planTrip({ ...sheetInput("BASE", "A", "B"), florenceMinutes: 150 });
    const thu = dayById(base, "THU");
    const next = dayById(longer, "THU");
    expect(next.driveHours.likely).toBeCloseTo(thu.driveHours.likely, 6);
    expect(next.arriveAbs.likely - thu.arriveAbs.likely).toBeCloseTo(60, 5);
    expect(next.florenceBlockMinutes).toBe(150);
  });

  it("a very late Wednesday pushes Thursday to preserve 8 hours of rest", () => {
    const plan = planTrip({
      ...sheetInput("BASE", "A", "B"),
      departures: { ...SHEET_DEPARTURES, WED: "22:00" },
    });
    const thu = dayById(plan, "THU");
    expect(thu.pushedByRest).toBe(true);
    expect(thu.departAbs).toBeCloseTo(dayById(plan, "WED").arriveAbs.likely + 480, 4);
  });

  it("describes the downstream cost of leaving the recommended Thursday", () => {
    const current = planTrip(sheetInput("BASE", "A", "B"));
    const colonial = planTrip(withChoice(sheetInput("BASE", "A", "B"), "THU", "C"));
    const text = describeDelta(current, colonial, "THU");
    expect(text).toMatch(/\+42 mi/);
    expect(text).toMatch(/Thursday becomes 8\.5 hours/);
    expect(text).toMatch(/Friday becomes 7\.5 hours/);
  });
});
