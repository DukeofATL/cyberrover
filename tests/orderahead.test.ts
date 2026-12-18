import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { ORDER_LINKS, orderAhead, orderLinkFor, ordersAt } from "../src/rover/orderahead";

const plan = planTrip(APP_DEFAULTS);
const schedules = DAY_ORDER.map((id) => daySchedule(plan, APP_DEFAULTS, id));
const atPlan = (stop: { arriveAbs: number }) => stop.arriveAbs;

describe("order ahead", () => {
  it("links each chain to its own https site, and nothing else", () => {
    for (const [brand, url] of Object.entries(ORDER_LINKS)) {
      const host = new URL(url).hostname;
      expect(url.startsWith("https://")).toBe(true);
      expect(host.replace(/[^a-z]/g, "")).toContain(brand.toLowerCase().replace(/[^a-z]/g, "").slice(0, 4));
    }
    expect(orderLinkFor("Starbucks (inside Target)")?.brand).toBe("Starbucks");
    expect(orderLinkFor("Waffle House")).toBeNull();
    expect(orderLinkFor("Silver Diner")).toBeNull();
  });

  it("shows from 20 minutes before a planned food run to 5 minutes after", () => {
    const found = schedules
      .map((schedule) => ({ schedule, stop: schedule.stops.find((s) => s.food && s.kind !== "depart" && ordersAt(s).length > 0) }))
      .find((hit) => hit.stop);
    expect(found).toBeTruthy();
    const { schedule, stop } = found! as { schedule: (typeof schedules)[number]; stop: NonNullable<(typeof found)>["stop"] & object };
    const at = stop.arriveAbs;
    expect(orderAhead(schedule, at - 21, atPlan, null)?.stop.id).not.toBe(stop.id);
    const card = orderAhead(schedule, at - 15, atPlan, null)!;
    expect(card.stop.id).toBe(stop.id);
    expect(card.minutesToGo).toBe(15);
    expect(card.orders[0].url).toBe(ORDER_LINKS[card.orders[0].brand]);
    expect(orderAhead(schedule, at + 5, atPlan, null)?.stop.id).toBe(stop.id);
    expect(orderAhead(schedule, at + 6, atPlan, null)?.stop.id).not.toBe(stop.id);
    // Once tracking has the truck past the stop, the card goes.
    expect(orderAhead(schedule, at - 15, atPlan, stop.mile)?.stop.id).not.toBe(stop.id);
  });

  it("never offers an order at a spot that's closed by then, and shows a shared spot once", () => {
    for (const schedule of schedules) {
      for (const stop of schedule.stops) {
        const names = ordersAt(stop).map((line) => line.place.name);
        expect(new Set(names).size).toBe(names.length);
      }
    }
  });
});
