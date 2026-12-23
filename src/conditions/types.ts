/** Shared shapes for the conditions layer. Times are America/New_York unless noted. */

export interface LatLon {
  lat: number;
  lon: number;
}

export type PrecipKind = "none" | "rain" | "snow" | "ice";
export type WeatherSeverity = "none" | "minor" | "moderate" | "severe";
export type JacketLevel = "none" | "light" | "jacket" | "heavy";
export type ForecastSource = "nws" | "open-meteo" | "none";
export type EtaSource = "manual" | "live" | "planned";

/** What every conditions hook returns. `stale` means `updatedAt` is missing or older than an hour. */
export interface ConditionsState<T> {
  data: T | null;
  updatedAt: string | null;
  stale: boolean;
  error: string | null;
  refresh: () => void;
}

export interface BBox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}
