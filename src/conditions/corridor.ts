import { polylineMiles, samplePolyline } from "./geo";
import { formatOffsetISO, tripInstant } from "./time";
import type { LatLon, WeatherSeverity } from "./types";
import {
  alertsAt,
  COLD_EFF_MI_PER_KWH,
  COLD_TEMP_F,
  dedupeAlerts,
  emptyWeatherCache,
  paddingFor,
  weatherAt,
  type CorridorAlert,
  type WeatherCache,
} from "./weather";
import type { Fetcher } from "./http";

export const SAMPLE_MILES = 25;

export interface CorridorLeg {
  id: string;
  points: LatLon[];
  /** ISO departure. */
  departAt: string;
  /** Unpadded drive minutes used to place each sample's ETA. */
  durationMinutes: number;
  miles?: number;
}

export interface CorridorSample {
  legId: string;
  lat: number;
  lon: number;
  miles: number;
  eta: string;
  place: string;
  tempF: number | null;
  feelsLikeF: number | null;
  windMph: number | null;
  precipProbability: number | null;
  condition: string;
  severity: WeatherSeverity;
  padding: number;
  cold: boolean;
}

export interface WeatherBand {
  startTime: string;
  endTime: string;
  nearPlace: string;
  condition: string;
  severity: WeatherSeverity;
}

export interface LegWeatherEffect {
  legId: string;
  /** Fraction added to the leg's drive time. 0.1 means +10%. */
  padding: number;
  /** Share of the leg below 40°F. */
  coldFraction: number;
  /** Blended mi/kWh when cold actually changes the scenario efficiency. */
  efficiency?: number;
}

export interface CorridorReport {
  samples: CorridorSample[];
  bands: WeatherBand[];
  alerts: CorridorAlert[];
  effects: LegWeatherEffect[];
  limitations: string[];
}

export function mergeBands(samples: CorridorSample[]): WeatherBand[] {
  const ordered = [...samples].sort((a, b) => a.eta.localeCompare(b.eta));
  const bands: WeatherBand[] = [];
  for (const sample of ordered) {
    if (!sample.condition) continue;
    const last = bands[bands.length - 1];
    if (last && last.condition === sample.condition && last.severity === sample.severity) {
      last.endTime = sample.eta;
      continue;
    }
    bands.push({
      startTime: sample.eta,
      endTime: sample.eta,
      nearPlace: sample.place,
      condition: sample.condition,
      severity: sample.severity,
    });
  }
  return bands;
}

export function effectsForLeg(
  legId: string,
  samples: CorridorSample[],
  baselineEff: number,
): LegWeatherEffect {
  const mine = samples.filter((sample) => sample.legId === legId && sample.tempF != null);
  if (mine.length === 0) return { legId, padding: 0, coldFraction: 0 };
  const padding = mine.reduce((sum, sample) => sum + sample.padding, 0) / mine.length;
  const coldFraction = mine.filter((sample) => sample.cold).length / mine.length;
  const blended = baselineEff * (1 - coldFraction) + COLD_EFF_MI_PER_KWH * coldFraction;
  const efficiency = Math.min(baselineEff, blended);
  return {
    legId,
    padding,
    coldFraction,
    efficiency: Math.abs(efficiency - baselineEff) < 1e-6 ? undefined : Math.round(efficiency * 1000) / 1000,
  };
}

function etaAt(departAt: string, durationMinutes: number, fraction: number): string {
  const start = Date.parse(departAt);
  const instant = new Date(start + fraction * durationMinutes * 60_000);
  return formatOffsetISO(instant);
}

export async function buildCorridor(
  legs: CorridorLeg[],
  options?: { fetcher?: Fetcher; cache?: WeatherCache; baselineEff?: number },
): Promise<CorridorReport> {
  const fetcher = options?.fetcher ?? fetch;
  const cache = options?.cache ?? emptyWeatherCache();
  const baselineEff = options?.baselineEff ?? 2.3;
  const limitations: string[] = [];
  const samples: CorridorSample[] = [];

  for (const leg of legs) {
    const line = leg.points.length >= 2 ? leg.points : [];
    if (line.length < 2 || !(leg.durationMinutes > 0)) continue;
    const total = leg.miles && leg.miles > 0 ? leg.miles : polylineMiles(line);
    const points = samplePolyline(line, SAMPLE_MILES);
    for (const point of points) {
      const fraction = total > 0 ? Math.min(1, point.miles / total) : 0;
      const eta = etaAt(leg.departAt, leg.durationMinutes, fraction);
      const result = await weatherAt(point, new Date(eta), { fetcher, cache });
      if (!result.weather) {
        if (result.limitation) limitations.push(result.limitation);
        samples.push({
          legId: leg.id,
          lat: point.lat,
          lon: point.lon,
          miles: point.miles,
          eta,
          place: "along the route",
          tempF: null,
          feelsLikeF: null,
          windMph: null,
          precipProbability: null,
          condition: "Unknown",
          severity: "none",
          padding: 0,
          cold: false,
        });
        continue;
      }
      const weather = result.weather;
      samples.push({
        legId: leg.id,
        lat: point.lat,
        lon: point.lon,
        miles: point.miles,
        eta,
        place: weather.place,
        tempF: weather.tempF,
        feelsLikeF: weather.feelsLikeF,
        windMph: weather.windMph,
        precipProbability: weather.precipProbability,
        condition: weather.condition,
        severity: weather.severity,
        padding: paddingFor(weather.kind, weather.heavy),
        cold: weather.tempF < COLD_TEMP_F,
      });
    }
  }

  const alertGroups = [];
  const seenPoints = new Set<string>();
  for (const sample of samples) {
    const key = `${sample.lat.toFixed(2)},${sample.lon.toFixed(2)}`;
    if (seenPoints.has(key)) continue;
    seenPoints.add(key);
    alertGroups.push(await alertsAt(sample, cache, fetcher));
  }

  return {
    samples,
    bands: mergeBands(samples.filter((sample) => sample.condition !== "Unknown")),
    alerts: dedupeAlerts(alertGroups),
    effects: legs.map((leg) => effectsForLeg(leg.id, samples, baselineEff)),
    limitations,
  };
}

/** Convenience for tests that already have absolute trip minutes. */
export function departIso(absMinutes: number): string {
  return formatOffsetISO(tripInstant(absMinutes));
}
