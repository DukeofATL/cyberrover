import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { leaveBy } from "../src/rover/leaveby";

const plan = planTrip(APP_DEFAULTS);
const schedule = daySchedule(plan, APP_DEFAULTS, "WED");
const day = plan.days.find((d) => d.id === "WED")!;
const leave = day.departAbs;
const planPct = Math.round(schedule.stops[0].departSoc * 100);
const truck = (soc: number, over = {}) => ({ soc, chargeLimit: 100, charging: "Disconnected", minutesToLimit: 0, ...over });

describe("leave-by card", () => {
  it("shows from 30 minutes before departure to 20 after, and goes once the truck is rolling", () => {
    expect(leaveBy(schedule, leave, leave - 31, null, null)).toBeNull();
    expect(leaveBy(schedule, leave, leave - 30, null, null)?.minutesToGo).toBe(30);
    expect(leaveBy(schedule, leave, leave + 20, null, null)?.minutesToGo).toBe(-20);
    expect(leaveBy(schedule, leave, leave + 21, null, null)).toBeNull();
    expect(leaveBy(schedule, leave, leave - 5, null, 3)).toBeNull();
  });

  it("names the first stop with its mile, time and charge", () => {
    const card = leaveBy(schedule, leave, leave - 10, null, null)!;
    const first = schedule.stops[1];
    expect(card.first).toMatchObject({ name: first.name, mile: first.mile, atAbs: first.arriveAbs });
    expect(card.chargeLine).toBe(`Plan leaves at ${planPct}%.`);
  });

  it("checks the truck's charge against the plan", () => {
    expect(leaveBy(schedule, leave, leave - 10, truck(planPct), null)).toMatchObject({ chargeTone: "ok", chargeLine: `Truck at ${planPct}%. Plan leaves at ${planPct}%.` });
    const low = leaveBy(schedule, leave, leave - 10, truck(planPct - 6), null)!;
    expect(low.chargeTone).toBe("watch");
    expect(low.chargeLine).toBe(`Truck at ${planPct - 6}%, 6 points under the plan's ${planPct}%.`);
    const capped = leaveBy(schedule, leave, leave - 10, truck(planPct - 6, { chargeLimit: planPct - 6 }), null)!;
    expect(capped.chargeLine).toContain(`charge limit is ${planPct - 6}%`);
    const charging = leaveBy(schedule, leave, leave - 20, truck(planPct - 4, { charging: "Charging", minutesToLimit: 12 }), null)!;
    expect(charging).toMatchObject({ chargeTone: "ok" });
    expect(charging.chargeLine).toContain("about 12 min to its limit");
  });
});
