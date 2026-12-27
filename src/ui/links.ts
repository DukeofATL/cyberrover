/** Opening places outside the app: Google Maps, and the Android share sheet (which reaches the Tesla app). */
export interface Spot {
  name: string;
  address?: string;
  lat?: number;
  lon?: number;
  phone?: string;
}

export function mapsUrl(spot: Spot): string {
  const query = spot.address ? `${spot.name}, ${spot.address}` : spot.lat != null && spot.lon != null ? `${spot.lat},${spot.lon}` : spot.name;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function canShare(): boolean {
  return typeof navigator !== "undefined" && typeof (navigator as Navigator & { share?: unknown }).share === "function";
}

/** Share text through the phone's share sheet; falls back to copying. Returns false when nothing happened. */
export async function shareText(title: string, text: string): Promise<boolean> {
  const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
  try {
    if (nav.share) {
      await nav.share({ title, text });
      return true;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function spotText(spot: Spot): string {
  return spot.address ? `${spot.name}, ${spot.address}` : spot.lat != null && spot.lon != null ? `${spot.name} (${spot.lat}, ${spot.lon})` : spot.name;
}

/**
 * A Google Maps search for food or coffee around a stop that has no scouted places. With the charger's point it searches
 * around the charger; with no point (a stop the truck picks) it searches around the phone, which is where the truck is.
 */
export function nearbyUrl(what: "food" | "coffee" | "park", point?: { lat: number; lon: number } | null): string {
  const term = what === "food" ? "restaurants" : what === "park" ? "park with walking trail" : "coffee";
  const query = point ? `${term} near ${point.lat.toFixed(5)},${point.lon.toFixed(5)}` : `${term} near me`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
