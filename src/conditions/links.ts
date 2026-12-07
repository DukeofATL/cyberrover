import type { LatLon } from "./types";

/** Google Maps directions. Works with no API key. */
export function googleMapsUrl(from: LatLon, to: LatLon, waypoints: LatLon[] = []): string {
  const origin = `${from.lat},${from.lon}`;
  const destination = `${to.lat},${to.lon}`;
  let url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&travelmode=driving`;
  if (waypoints.length > 0) {
    url += `&waypoints=${waypoints.map((point) => `${point.lat},${point.lon}`).join("|")}`;
  }
  return url;
}

/** Waze navigation from one point to another. */
export function wazeUrl(from: LatLon, to: LatLon): string {
  return `https://www.waze.com/ul?from=${from.lat},${from.lon}&to=${to.lat},${to.lon}&navigate=yes`;
}

export function legLinks(from: LatLon, to: LatLon, waypoints: LatLon[] = []): { google: string; waze: string } {
  return { google: googleMapsUrl(from, to, waypoints), waze: wazeUrl(from, to) };
}
