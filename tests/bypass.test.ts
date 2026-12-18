import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, BYPASS_VIA, dayById, planTrip } from "../src/engine";
import { legBetween } from "../src/engine/model";
import { buildLivePlan } from "../src/conditions/live";
import { chargerConfidence } from "../src/conditions/chargers";

describe("Tappan Zee bypass", () => {
  it("is the app default and drives Friday on the bypass leg", () => {
    expect(APP_DEFAULTS.route).toBe("BYPASS");
    const plan = planTrip(APP_DEFAULTS);
    const fri = dayById(plan, "FRI");
    expect(fri.miles).toBeCloseTo(legBetween("THU_MD", "DEST", "BYPASS").miles, 5);
    expect(fri.miles).toBeGreaterThan(legBetween("THU_MD", "DEST", "I95", true).miles);
    expect(fri.note).toMatch(/Tappan Zee/);
  });

  it("covers every Thursday hotel both ways", () => {
    for (const hotel of ["THU_A", "THU_B", "THU_C", "THU_MD", "THU_DE"]) {
      if (hotel === "THU_MD" || hotel === "THU_DE") {
        expect(legBetween(hotel, "DEST", "BYPASS").variant).toBe("BYPASS");
        continue;
      }
      expect(legBetween(hotel, "DEST", "BYPASS").variant).toBe("BYPASS");
      expect(legBetween("DEST", hotel, "BYPASS").variant).toBe("BYPASS");
    }
  });

  it("leaves the workbook route alone when no route is given", () => {
    const { route: _route, ...workbook } = APP_DEFAULTS;
    const fri = dayById(planTrip(workbook), "FRI");
    expect(fri.miles).toBeCloseTo(legBetween("THU_MD", "DEST", "I95", true).miles, 5);
  });

  it("never names a Bronx charger on the bypass", () => {
    const plan = planTrip({ ...APP_DEFAULTS, scenario: "BASE" });
    const names = dayById(plan, "FRI").stops.map((stop) => stop.name).join(" ");
    expect(names).not.toMatch(/Bronx|Little Ferry/);
    const report = chargerConfidence(plan);
    expect(report.stops.map((stop) => stop.name).join(" ")).not.toMatch(/Bronx/);
  });

  it("asks live traffic to cross the bridge on Friday and Monday legs", async () => {
    const urls: string[] = [];
    const fetcher = async (url: string) => {
      urls.push(url);
      return new Response("{}", { status: 503 });
    };
    // Every source fails here, so the build rejects and the cache keeps its last snapshot.
    await expect(buildLivePlan(APP_DEFAULTS, {}, { fetcher, tomtomKey: "test" })).rejects.toThrow(/No live data/);
    const bridge = `${BYPASS_VIA.lat},${BYPASS_VIA.lon}`;
    const routed = urls.filter((url) => url.includes("calculateRoute"));
    const crossing = routed.filter((url) => url.includes(bridge));
    expect(crossing.length).toBeGreaterThanOrEqual(2);
    for (const url of crossing) expect(url).toMatch(/41.42,-73/);
  });
});

describe("bypass versus I-95 with live traffic", () => {
  it("reports how many minutes the bridge saves on Friday", async () => {
    const fixture = (await import("./fixtures/conditions/tomtom-route.json")).default as {
      routes: { summary: Record<string, number | string> }[];
    };
    const bridge = `${BYPASS_VIA.lat},${BYPASS_VIA.lon}`;
    const fetcher = async (url: string) => {
      if (!url.includes("calculateRoute")) return new Response("{}", { status: 503 });
      const body = structuredClone(fixture);
      // Through the Bronx takes 45 minutes longer than across the bridge in this fake.
      const seconds = url.includes("41.42,-73") ? (url.includes(bridge) ? 30000 : 32700) : 7200;
      body.routes[0].summary.travelTimeInSeconds = seconds;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const live = await buildLivePlan(APP_DEFAULTS, {}, { fetcher, tomtomKey: "test" });
    const fri = live.routeCompare.find((row) => row.dayId === "FRI");
    expect(fri?.legId).toBe("THU_MD>DEST");
    expect(fri?.bypassSavesMinutes).toBeCloseTo(45, 5);
  });
});

describe("verified hotel addresses", () => {
  it("drives the re-routed legs in the ROVER model and the sheet's legs in the workbook", () => {
    const rover = legBetween("FLORENCE", "THU_A", "I95", true);
    const sheet = legBetween("FLORENCE", "THU_A", "I95", false);
    expect(rover.fixed).toBe(true);
    expect(sheet.fixed).toBeUndefined();
    expect(rover.miles).not.toBeCloseTo(sheet.miles, 1);
    const plan = planTrip({ ...APP_DEFAULTS, selections: { ...APP_DEFAULTS.selections, THU: "A" } });
    expect(dayById(plan, "THU").toName).toMatch(/Wilmington Christiana/);
    const workbook = planTrip({ ...APP_DEFAULTS, model: "WORKBOOK", selections: { ...APP_DEFAULTS.selections, THU: "A" } });
    expect(dayById(workbook, "THU").toName).toMatch(/Wilson I-95/);
  });
});
