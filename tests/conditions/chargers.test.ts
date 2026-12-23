import { describe, expect, it } from "vitest";
import { planTrip, SHEET_DEPARTURES, type PlanInput } from "../../src/engine";
import { chargerConfidence } from "../../src/conditions/chargers";

function input(scenario: PlanInput["scenario"]): PlanInput {
  return {
    selections: { WED: "A", THU: "B", MON: "A", TUE: "B" },
    departures: { ...SHEET_DEPARTURES },
    startSocWednesday: 1,
    morningSoc: 0.9,
    scenario,
    florenceMinutes: 90,
  };
}

describe("charger confidence", () => {
  it("picks a backup Supercharger within 25 miles", () => {
    const report = chargerConfidence(planTrip(input("BASE")));
    const palm = report.stops.find((stop) => stop.name.includes("Palm Coast"));
    expect(palm).toBeTruthy();
    expect(palm?.lowSoc).toBe(false);
    expect(palm?.arriveSoc).toBeGreaterThanOrEqual(0.15);
    expect(palm?.backup).toBeTruthy();
    expect(palm?.backup?.miles).toBeLessThanOrEqual(25);
    expect(palm?.backup?.miles).toBeGreaterThan(10);
    expect(palm?.backup?.name).toMatch(/Daytona/);
  });

  it("flags a cold arrival under 15%", () => {
    const report = chargerConfidence(planTrip(input("COLD")));
    const gateway = report.stops.find((stop) => stop.legId === "ORIGIN>WED_A");
    expect(gateway?.name).toMatch(/Daytona/);
    expect(gateway?.arriveSoc).toBeLessThan(0.15);
    expect(gateway?.lowSoc).toBe(true);
    expect(gateway?.backup?.id).not.toBe("SC_DAYTONA_GATEWAY");
    expect(report.lowSocCount).toBeGreaterThan(0);
  });
});
