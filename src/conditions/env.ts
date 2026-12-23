/**
 * Client-side TomTom key, domain-locked to https://dukeofatl.github.io.
 * `VITE_TOMTOM_KEY` overrides it. The same value lives in `.env.production`.
 */
export const DEFAULT_TOMTOM_KEY = "Hfb2IcbtlXQX7rIIvkgSqHNP3Xm0t515";

export const TOMTOM_ORIGIN = "https://dukeofatl.github.io";

export function tomtomKey(override?: string): string {
  if (override && override.trim()) return override.trim();
  const raw = import.meta.env?.VITE_TOMTOM_KEY;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return DEFAULT_TOMTOM_KEY;
}

/** Limits found by calling the APIs on Dec 7, 2026. The UI can show these. */
export const API_LIMITS = [
  "TomTom rejects requests whose Referer is not https://dukeofatl.github.io (403 InvalidReferer). The browser sets that header only when the page itself is served from that origin. CORS allows that origin and no other.",
  "TomTom's incident bbox must be under 10,000 km², so a full Deerfield-to-Bethany box fails. Incidents are requested in tiles along the polyline and then kept only when they sit within 1 km of the route.",
  "A departAt of Dec 16 requested on Dec 7 returned historical typical time (traffic delay 0, historic time equal to travel time). Live delay shows up only close to departure.",
  "NWS hourly forecasts cover about 7 days. On Dec 7 they ended Dec 13, before the Dec 16 departure, so those hours fall through to Open-Meteo.",
  "Open-Meteo hourly start dates currently run through Dec 22. Dec 28–30 has no hourly forecast from either source until that window moves forward.",
  "NWS and Open-Meteo both send Access-Control-Allow-Origin: *. A browser User-Agent cannot be overwritten from script; NWS accepts the browser's own User-Agent.",
] as const;
