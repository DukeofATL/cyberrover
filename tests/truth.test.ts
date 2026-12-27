import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip, type DayId } from "../src/engine";
import { PACK_KWH } from "../src/engine/model";
import { daySchedule, type DaySchedule } from "../src/rover/schedule";
import { tripAbs } from "../src/conditions/time";
import { learnedEfficiency, truckTruth } from "../src/truck/truth";
import type { TruckReading } from "../src/truck/client";

const schedulesFor = (input = APP_DEFAULTS) => {
  const plan = planTrip(input);
  const out = {} as Record<DayId, DaySchedule>;
  for (const id of DAY_ORDER) out[id] = daySchedule(plan, input, id);
  return out;
};

const reading = (over: Partial<TruckReading>): TruckReading => ({
  state: "online",
  at: Date.parse("2026-12-16T23:30:00-05:00"),
  soc: 31,
  rangeMi: null,
  chargeLimit: 80,
  charging: null,
  chargerKw: null,
  minutesToLimit: null,
  lat: null,
  lon: null,
  heading: null,
  speedMph: null,
  shift: "P",
  odometerMi: 10000,
  outsideF: 50,
  name: "Truck",
  ...over,
});

describe("learning real efficiency from the truck", () => {
  it("reads miles per kWh from drives and skips a pair that hides a charge", () => {
    const t0 = Date.parse("2026-12-16T17:00:00-05:00");
    const points = [
      { at: t0, soc: 80, odo: 1000 },
      { at: t0 + 3600_000, soc: 46, odo: 1100 }, // 100 mi on 34%
      { at: t0 + 5400_000, soc: 44, odo: 1101 }, // charged in between: implied 0.4 mi/kWh would be skipped... here it's a real 1 mi drop
      { at: t0 + 9000_000, soc: 45, odo: 1150 }, // charge hidden in the pair: the charge went up, skipped
    ];
    const learned = learnedEfficiency(points)!;
    expect(learned.miles).toBe(100);
    expect(learned.miPerKwh).toBeCloseTo(100 / (0.34 * PACK_KWH), 2);
  });

  it("waits for 40 miles of evidence", () => {
    expect(learnedEfficiency([{ at: 1, soc: 80, odo: 0 }, { at: 2, soc: 70, odo: 30 }])).toBeNull();
  });
});

describe("the truck's charge in the plan", () => {
  it("starts Thursday at the truck's charge when it's parked at Thursday's hotel the night before", () => {
    const schedules = schedulesFor();
    const start = schedules.THU.stops[0].point!;
    const r = reading({ lat: start.lat, lon: start.lon, soc: 31 });
    const truth = truckTruth({ input: APP_DEFAULTS, reading: r, now: r.at!, nowAbs: tripAbs(new Date(r.at!)), schedules, track: null, points: [] });
    expect(truth.startSocByDay).toEqual({ THU: 0.31 });
    const input = { ...APP_DEFAULTS, startSocByDay: truth.startSocByDay };
    const thu = daySchedule(planTrip(input), input, "THU");
    expect(thu.stops[0].departSoc).toBeCloseTo(0.31, 2);
    // From 31%, the first charge comes well before the 209-mile stop the full-battery plan had.
    const first = thu.stops.find((s) => s.kind === "charge")!;
    expect(first.mile).toBeLessThan(60);
    expect(first.arriveSoc).toBeGreaterThanOrEqual(0.1);
  });

  it("carries a reading on the road back to the start when no charge has happened yet", () => {
    const schedules = schedulesFor();
    const r = reading({ soc: 50, at: Date.parse("2026-12-16T18:30:00-05:00") });
    const track = { dayId: "WED" as const, mile: 60, fraction: 0.2, offRouteMiles: 0.3, onRoute: true, offPlanClock: false, plannedAbs: 0, gapMinutes: 0, rawGapMinutes: 0 } as never;
    const truth = truckTruth({ input: APP_DEFAULTS, reading: r, now: r.at!, nowAbs: tripAbs(new Date(r.at!)), schedules, track, points: [] });
    // With no learned figure yet, Rover plans at the 1.9 mi/kWh the truck showed Wednesday night.
    expect(truth.startSocByDay!.WED).toBeCloseTo(0.5 + 60 / 1.9 / PACK_KWH, 3);
  });

  it("ignores a stale reading from a truck that's awake", () => {
    const schedules = schedulesFor();
    const start = schedules.THU.stops[0].point!;
    const r = reading({ lat: start.lat, lon: start.lon, at: Date.parse("2026-12-16T21:00:00-05:00") });
    const now = Date.parse("2026-12-16T23:30:00-05:00");
    const truth = truckTruth({ input: APP_DEFAULTS, reading: r, now, nowAbs: tripAbs(new Date(now)), schedules, track: null, points: [] });
    expect(truth.startSocByDay).toBeUndefined();
  });
});

describe("the truck's live charge after a charge today", () => {
  const base = { ...APP_DEFAULTS, startSocWednesday: 0.55 };
  const plan = planTrip(base);

  it("re-traces the hotel arrival from the truck's charge on the road", () => {
    const input = { ...base, liveAnchor: { dayId: "WED" as const, mile: 230, soc: 0.45 } };
    const wed = daySchedule(plan, input, "WED");
    const hotel = wed.stops[wed.stops.length - 1];
    expect(hotel.arriveSoc).toBeCloseTo(0.45 - (wed.totalMiles - 230) / 2.3 / PACK_KWH, 2);
    expect(wed.soc.end).toBeCloseTo(hotel.arriveSoc, 5);
    // Stops behind the truck keep what they showed.
    expect(wed.stops.find((s) => s.name.startsWith("Sebastian"))!.departSoc).toBeCloseTo(0.57, 2);
  });

  it("re-plans a charge still ahead from what the truck has", () => {
    const input = { ...base, liveAnchor: { dayId: "WED" as const, mile: 150, soc: 0.7 } };
    const wed = daySchedule(plan, input, "WED");
    const daytona = wed.stops.find((s) => s.name.startsWith("Daytona"))!;
    expect(daytona.arriveSoc).toBeCloseTo(0.7 - (daytona.mile - 150) / 2.3 / PACK_KWH, 2);
    // Only what the last stretch needs: the hotel comes in at 20%, and the stop is shorter than the plan's.
    expect(wed.stops[wed.stops.length - 1].arriveSoc).toBeCloseTo(0.2, 2);
    expect(daytona.minutes).toBeLessThan(daySchedule(plan, base, "WED").stops.find((s) => s.name.startsWith("Daytona"))!.minutes);
  });

  it("anchors from a reading on the road after a charge", () => {
    const schedules = schedulesFor(base);
    const r = reading({ soc: 45, at: Date.parse("2026-12-16T23:30:00-05:00") });
    const track = { dayId: "WED" as const, mile: 290, fraction: 0.9, offRouteMiles: 0.2, onRoute: true, offPlanClock: false, plannedAbs: 0, gapMinutes: 0, rawGapMinutes: 0 } as never;
    const truth = truckTruth({ input: base, reading: r, now: r.at!, nowAbs: tripAbs(new Date(r.at!)), schedules, track, points: [] });
    expect(truth.liveAnchor).toEqual({ dayId: "WED", mile: 290, soc: 0.45 });
    expect(truth.startSocByDay).toBeUndefined();
  });
});

describe("tonight's charge sized for tomorrow", () => {
  it("sizes tonight's charge to make LIVE with half an hour in hand, by the planned departure", async () => {
    const { tonightTarget } = await import("../src/ui/Today");
    const at = (dep: string) => tonightTarget({ ...APP_DEFAULTS, efficiencyScale: 1.9 / 2.3, departures: { ...APP_DEFAULTS.departures, THU: dep } }, "WED")!;
    const eight = at("08:00");
    const early = at("07:30");
    // With LIVE at Santee, both departures make the half-hour buffer, and leaving earlier never needs more charge.
    for (const t of [eight, early]) {
      expect(t.short).toBe(false);
      expect(t.atAbs).toBeLessThanOrEqual(t.deadlineAbs! - 30);
    }
    expect(early.target).toBeLessThanOrEqual(eight.target);
  });

  it("splits a low morning into two fast stops instead of one charge to 100%", () => {
    const input = { ...APP_DEFAULTS, efficiencyScale: 1.9 / 2.3, startSocByDay: { THU: 0.3 } };
    const thu = daySchedule(planTrip(input), input, "THU");
    const work = thu.stops.find((s) => s.kind === "work")!;
    const before = thu.stops.filter((s) => s.kind === "charge" && s.mile < work.mile);
    expect(before.length).toBe(2);
    for (const stop of before) expect(stop.departSoc).toBeLessThanOrEqual(0.85);
  });
});
