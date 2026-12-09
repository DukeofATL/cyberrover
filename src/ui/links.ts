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
