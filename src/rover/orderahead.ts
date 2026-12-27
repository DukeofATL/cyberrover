import type { DaySchedule, ScheduleStop } from "./schedule";
import { pickOpen, placesFor, type Place } from "./places";

/**
 * Each chain's own ordering page, checked Dec 8 2026 against the brand's own site.
 * On the phone these open the brand's app when it's installed, where the login and card are already saved.
 * Rover never places or pays for an order. Waffle House has no single ordering page, so it has none.
 */
export const ORDER_LINKS: Record<string, string> = {
  Starbucks: "https://www.starbucks.com/stores-and-ordering",
  "Chick-fil-A": "https://www.chick-fil-a.com/menu",
  Wawa: "https://www.wawa.com/ways-to-order",
  "Jersey Mike's": "https://www.jerseymikes.com/order",
  "Dunkin'": "https://www.dunkindonuts.com/mobile-app/",
  "Panda Express": "https://www.pandaexpress.com/order",
  "Panera Bread": "https://www.panerabread.com/en-us/start-an-order.html",
  Bojangles: "https://www.bojangles.com/order/",
  "First Watch": "https://firstwatch.com/mobile-app",
  Chipotle: "https://www.chipotle.com/order/home",
  CAVA: "https://cava.com/discover",
};

/** The nudge shows from this many minutes before the stop. */
export const ORDER_LEAD_MIN = 20;
/** And stays up this long after the planned time, in case the stop runs a little late. */
export const ORDER_TAIL_MIN = 5;

export interface OrderLink {
  brand: string;
  url: string;
}

/** The chain's ordering page, matched on the start of the place's name ("Wawa (at the Supercharger)"). */
export function orderLinkFor(name: string): OrderLink | null {
  const brand = Object.keys(ORDER_LINKS).find((key) => name.startsWith(key));
  return brand ? { brand, url: ORDER_LINKS[brand] } : null;
}

export interface OrderLine extends OrderLink {
  kind: "food" | "coffee";
  place: Place;
  /** The saved order, or null while it's still to come. */
  dish: string | null;
}

export interface OrderAhead {
  stop: ScheduleStop;
  atAbs: number;
  /** Minutes until the stop; negative once its time has passed. */
  minutesToGo: number;
  orders: OrderLine[];
}

/** The food and coffee at a stop that can be ordered ahead, the spot Rover picks for when the truck is there. */
export function ordersAt(stop: ScheduleStop): OrderLine[] {
  if (stop.kind === "depart") return [];
  const places = placesFor(stop.nodeId);
  const arrive = stop.arriveAbs;
  const leave = Math.max(stop.departAbs, stop.arriveAbs);
  const out: OrderLine[] = [];
  const food = pickOpen(places.food, arrive, leave);
  const coffee = stop.kind === "arrive" ? null : pickOpen(places.coffee, arrive, leave);
  for (const [kind, hit] of [
    ["food", food],
    ["coffee", coffee],
  ] as const) {
    if (!hit || hit.state === "closed") continue;
    const link = orderLinkFor(hit.pick.name);
    if (!link || out.some((line) => line.place.name === hit.pick.name)) continue;
    const dish = hit.pick.dish && hit.pick.dish !== "Order to come" ? hit.pick.dish : null;
    out.push({ ...link, kind, place: hit.pick, dish });
  }
  return out;
}

/**
 * The order-ahead card: from 20 minutes before a stop with a planned food run until 5 minutes after,
 * when the spot there is a chain with its own ordering page. timeOf moves the stop's time by tracking.
 */
export function orderAhead(schedule: DaySchedule, nowAbs: number, timeOf: (stop: ScheduleStop) => number, passedMile: number | null): OrderAhead | null {
  for (const stop of schedule.stops) {
    if (!stop.food || stop.kind === "depart") continue;
    if (passedMile != null && stop.mile <= passedMile + 0.5) continue;
    const atAbs = timeOf(stop);
    const minutesToGo = Math.round(atAbs - nowAbs);
    if (minutesToGo > ORDER_LEAD_MIN || minutesToGo < -ORDER_TAIL_MIN) continue;
    const orders = ordersAt(stop);
    if (orders.length === 0) continue;
    return { stop, atAbs, minutesToGo, orders };
  }
  return null;
}
