import { useEffect, useState } from "react";
import type { LatLon } from "../conditions/types";
import { fetchStalls, readLink, type StallSite } from "./client";
import { useTruck } from "./useTruck";

/** How often to ask while the truck is close to the stop. Tesla refreshes stall counts about this often. */
export const STALL_POLL_MS = 3 * 60_000;
/** Start asking once the truck is this close to the charge stop. */
export const STALL_RANGE_MI = 30;
/** A Supercharger this close to the planned stop counts as the same site. */
export const SAME_SITE_MI = 1.5;

export function milesApart(a: LatLon, b: LatLon): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

/** The Supercharger Tesla lists at the planned stop, or null when none is within a mile and a half. */
export function siteAt(sites: StallSite[], point: LatLon): StallSite | null {
  let best: StallSite | null = null;
  let bestMi = SAME_SITE_MI;
  for (const s of sites) {
    const mi = milesApart(point, s);
    if (mi <= bestMi) {
      best = s;
      bestMi = mi;
    }
  }
  return best;
}

export interface StallWords {
  text: string;
  /** "live" for a normal count, "watch" when the site is closed or nearly full. */
  tone: "live" | "watch";
}

export function stallWords(site: StallSite): StallWords | null {
  if (site.closed) return { text: "Site closed", tone: "watch" };
  if (site.open == null || site.total == null) return null;
  const open = Math.max(0, Math.min(site.open, site.total));
  if (open === 0) return { text: `All ${site.total} stalls busy`, tone: "watch" };
  return { text: `${open} of ${site.total} stalls open`, tone: open <= 1 ? "watch" : "live" };
}

/** True when the truck is awake and close enough to the stop that a stall count is worth a call. */
export function stallsWorthAsking(truck: { state: string; lat: number | null; lon: number | null } | null, point: LatLon | null): boolean {
  if (!truck || !point || truck.state !== "online" || truck.lat == null || truck.lon == null) return false;
  return milesApart({ lat: truck.lat, lon: truck.lon }, point) <= STALL_RANGE_MI;
}

/**
 * Open stalls at a charge stop, read from the truck while it drives within 30 miles of it.
 * Asks only when the truck is already awake, so a parked truck is never woken for this.
 */
export function useStalls(point: LatLon | null, enabled: boolean): StallWords | null {
  const truck = useTruck();
  const reading = truck?.reading ?? null;
  const near = enabled && !!truck?.link && stallsWorthAsking(reading, point);
  const [words, setWords] = useState<StallWords | null>(null);

  useEffect(() => {
    if (!near || !point) {
      setWords(null);
      return;
    }
    let alive = true;
    const ask = async () => {
      const link = readLink();
      if (!link || document.visibilityState !== "visible") return;
      try {
        const r = await fetchStalls(link);
        if (!alive) return;
        const site = r.state === "online" ? siteAt(r.sites, point) : null;
        setWords(site ? stallWords(site) : null);
      } catch {
        /* A missed count just leaves the chip off. */
      }
    };
    void ask();
    const id = setInterval(ask, STALL_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [near, point?.lat, point?.lon]);

  return near ? words : null;
}
