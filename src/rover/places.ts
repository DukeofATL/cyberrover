import placesJson from "../data/places.json";

/** One vetted place near a stop. */
export interface Place {
  name: string;
  address?: string;
  lat?: number;
  lon?: number;
  miles?: number;
  minutes?: number;
  hours?: string;
  dish?: string;
  verified?: boolean;
  source?: string;
  note?: string;
  /** What the place is known for, in our words. Not your order. */
  known?: string;
}

export interface AnchorPlaces {
  field?: Place[];
  food?: Place[];
  coffee?: Place[];
  sameAs?: string;
}

const data = placesJson as { orders: Record<string, string>; anchors: Record<string, AnchorPlaces> };

/** Your usual order at a chain, matched on the start of the place's name ("Wawa (at the Supercharger)"). */
export function orderFor(name: string): string | undefined {
  const chain = Object.keys(data.orders).find((key) => name.startsWith(key));
  return chain ? data.orders[chain] : undefined;
}

/** Fills in each spot's order: its own line if it has one, else the chain's, else "Order to come" for food. */
function withOrders(entry: AnchorPlaces): AnchorPlaces {
  const fill = (list: Place[] | undefined, food: boolean) =>
    list?.map((place) => ({ ...place, dish: place.dish ?? orderFor(place.name) ?? (food ? "Order to come" : undefined) }));
  return { ...entry, food: fill(entry.food, true), coffee: fill(entry.coffee, false) };
}

const anchors: Record<string, AnchorPlaces> = Object.fromEntries(
  Object.entries(data.anchors).map(([id, entry]) => [id, withOrders(entry)]),
);

/** Places for an anchor (a hotel, the Florence stop, a charger), following `sameAs` links. */
export function placesFor(anchorId: string | null | undefined): AnchorPlaces {
  let id = anchorId ?? "";
  for (let hops = 0; hops < 3; hops += 1) {
    const entry = anchors[id];
    if (!entry) return {};
    if (!entry.sameAs) return entry;
    id = entry.sameAs;
  }
  return {};
}

export function hasField(anchorId: string | null | undefined): boolean {
  return (placesFor(anchorId).field ?? []).length > 0;
}

/** Minutes after midnight for "9 PM", "6:30 AM", "noon" or "midnight"; null when it can't tell. */
function clockOf(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (t === "noon") return 12 * 60;
  if (t === "midnight") return 24 * 60;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(t);
  if (!m) return null;
  const hour = Number(m[1]) % 12 + (m[3] === "pm" ? 12 : 0);
  return hour * 60 + Number(m[2] ?? 0);
}

const TIME = String.raw`(\d{1,2}(?::\d{2})?\s*[AP]M|noon|midnight)`;

/** Opening and closing clock from the free-text hours in places.json. Either end may be unknown. */
export function parseHours(hours: string | undefined): { opens: number | null; closes: number | null; allDay: boolean } {
  const none = { opens: null, closes: null, allDay: false };
  if (!hours) return none;
  if (/24 hours/i.test(hours)) return { opens: 0, closes: 24 * 60, allDay: true };
  const range = new RegExp(`${TIME}\\s+to\\s+${TIME}`, "i").exec(hours);
  if (range) {
    const opens = clockOf(range[1]);
    let closes = clockOf(range[2]);
    if (opens != null && closes != null && closes <= opens) closes += 24 * 60;
    return { opens, closes, allDay: false };
  }
  const until = new RegExp(`(?:until|closes)\\s+${TIME}`, "i").exec(hours);
  if (until) {
    let closes = clockOf(until[1]);
    // "Until 1 AM" runs past midnight.
    if (closes != null && closes < 5 * 60) closes += 24 * 60;
    return { opens: null, closes, allDay: false };
  }
  const opens = new RegExp(`opens\\s+${TIME}`, "i").exec(hours);
  if (opens) return { opens: clockOf(opens[1]), closes: null, allDay: false };
  return none;
}

export type OpenState = "open" | "closing" | "closed" | "unknown";

/**
 * Whether a place is usable during a stop that runs from `arriveClock` to `leaveClock` (minutes after midnight, may pass 1440).
 * Closed means it shuts within ten minutes of arrival or opens within ten minutes of leaving.
 * Closing means under half an hour after arrival.
 */
export function openDuring(place: Place, arriveClock: number, leaveClock: number): OpenState {
  const { opens, closes, allDay } = parseHours(place.hours);
  if (allDay) return "open";
  if (opens == null && closes == null) return "unknown";
  const arrive = ((arriveClock % 1440) + 1440) % 1440;
  const leave = arrive + Math.max(0, leaveClock - arriveClock);
  if (opens != null && leave - 10 < opens) return "closed";
  if (closes != null && arrive + 10 >= closes) return "closed";
  if (closes != null && arrive + 30 > closes) return "closing";
  return "open";
}

/** The first place in a list that will be open for the stop, and whether the planned pick was passed over. */
export function pickOpen(list: Place[] | undefined, arriveClock: number, leaveClock: number): { pick: Place; state: OpenState; skipped: Place | null; backup: Place | null } | null {
  if (!list || list.length === 0) return null;
  const first = list[0];
  const firstState = openDuring(first, arriveClock, leaveClock);
  if (firstState !== "closed") return { pick: first, state: firstState, skipped: null, backup: list[1] ?? null };
  for (const place of list.slice(1)) {
    const state = openDuring(place, arriveClock, leaveClock);
    if (state !== "closed") return { pick: place, state, skipped: first, backup: null };
  }
  return { pick: first, state: "closed", skipped: null, backup: list[1] ?? null };
}

/** Every food spot at a stop with whether it's usable then: the list's own order, with places that are closed by then moved to the end. */
export function foodAt(list: Place[] | undefined, arriveClock: number, leaveClock: number): { place: Place; state: OpenState }[] {
  const rows = (list ?? []).map((place) => ({ place, state: openDuring(place, arriveClock, leaveClock) }));
  return [...rows.filter((r) => r.state !== "closed"), ...rows.filter((r) => r.state === "closed")];
}
