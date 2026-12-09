import { placeIndex } from "./graph";
import { nearestPoint } from "./geo";
import { fetchJson, NWS_HEADERS, type Fetcher } from "./http";
import { addCalendarDays, zonedDayKey, zonedHourKey } from "./time";
import type { ForecastSource, JacketLevel, LatLon, PrecipKind, WeatherSeverity } from "./types";

export const COLD_EFF_MI_PER_KWH = 2.0;
export const BASE_EFF_MI_PER_KWH = 2.3;
export const COLD_TEMP_F = 40;

const JACKETS = ["none", "light", "jacket", "heavy"] as const;

export function jacketLevel(feelsLikeF: number, baby = false): JacketLevel {
  let index = 3;
  if (feelsLikeF >= 68) index = 0;
  else if (feelsLikeF >= 55) index = 1;
  else if (feelsLikeF >= 40) index = 2;
  if (baby) index = Math.min(3, index + 1);
  return JACKETS[index];
}

export function parseWindMph(text: string | undefined): number {
  if (!text) return 0;
  const nums = [...text.matchAll(/(\d+(?:\.\d+)?)/g)].map((match) => Number(match[1]));
  if (nums.length === 0) return 0;
  return Math.max(...nums);
}

/** Wind chill below 50°F, heat index from 80°F when humidity is known, otherwise the air temperature. */
export function feelsLikeF(tempF: number, windMph: number, humidityPct?: number | null): number {
  if (tempF <= 50 && windMph >= 3) {
    const wind = Math.pow(windMph, 0.16);
    return 35.74 + 0.6215 * tempF - 35.75 * wind + 0.4275 * tempF * wind;
  }
  if (tempF >= 80 && humidityPct != null && Number.isFinite(humidityPct)) {
    const rh = humidityPct;
    let hi =
      -42.379 +
      2.04901523 * tempF +
      10.14333127 * rh -
      0.22475541 * tempF * rh -
      0.00683783 * tempF * tempF -
      0.05481717 * rh * rh +
      0.00122874 * tempF * tempF * rh +
      0.00085282 * tempF * rh * rh -
      0.00000199 * tempF * tempF * rh * rh;
    if (rh < 13 && tempF <= 112) hi -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(tempF - 95)) / 17);
    else if (rh > 85 && tempF <= 87) hi += ((rh - 85) / 10) * ((87 - tempF) / 5);
    return hi;
  }
  return tempF;
}

export interface PrecipClass {
  kind: PrecipKind;
  heavy: boolean;
}

export function classifyText(text: string): PrecipClass {
  const lower = text.toLowerCase();
  const heavy = lower.includes("heavy");
  if (lower.includes("ice") || lower.includes("freezing") || lower.includes("sleet") || lower.includes("wintry")) {
    return { kind: "ice", heavy: true };
  }
  if (lower.includes("snow") || lower.includes("flurr")) return { kind: "snow", heavy };
  if (lower.includes("rain") || lower.includes("shower") || lower.includes("drizzle") || lower.includes("thunder")) {
    return { kind: "rain", heavy };
  }
  return { kind: "none", heavy: false };
}

export function classifyWmo(code: number): PrecipClass {
  if (code === 56 || code === 57 || code === 66 || code === 67) return { kind: "ice", heavy: code === 67 || code === 66 };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { kind: "snow", heavy: code === 75 || code === 86 };
  if ((code >= 51 && code <= 65) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99)) {
    return { kind: "rain", heavy: code === 65 || code === 82 };
  }
  return { kind: "none", heavy: false };
}

export function conditionLabel(kind: PrecipKind, heavy: boolean, fallback = "Clear"): string {
  if (kind === "ice") return "Ice";
  if (kind === "snow") return heavy ? "Heavy snow" : "Snow";
  if (kind === "rain") return heavy ? "Heavy rain" : "Rain";
  return fallback || "Clear";
}

export function severityFor(kind: PrecipKind, heavy: boolean): WeatherSeverity {
  if (kind === "ice" || (kind === "snow" && heavy)) return "severe";
  if (kind === "snow" || (kind === "rain" && heavy)) return "moderate";
  if (kind === "rain") return "minor";
  return "none";
}

/** Heavy rain +10%, heavy snow +25%, ice +40%. Light precip does not add time. */
export function paddingFor(kind: PrecipKind, heavy: boolean): number {
  if (kind === "ice") return 0.4;
  if (kind === "snow" && heavy) return 0.25;
  if (kind === "rain" && heavy) return 0.1;
  return 0;
}

export function rainGear(precipProbability: number | null, kind: PrecipKind): boolean {
  return (precipProbability ?? 0) >= 40 || kind === "rain" || kind === "snow" || kind === "ice";
}

export function dogNotes(tempF: number, kind: PrecipKind): string[] {
  const notes: string[] = [];
  if (tempF > 80) notes.push("Hot for the dog: short stops, water, shade, and no hot pavement.");
  if (tempF < 25 || kind === "ice") notes.push("Cold or ice: booties or a very short walk so paws stay safe.");
  return notes;
}

export interface HourlyWeather {
  tempF: number;
  feelsLikeF: number;
  windMph: number;
  precipProbability: number | null;
  kind: PrecipKind;
  heavy: boolean;
  condition: string;
  severity: WeatherSeverity;
  source: ForecastSource;
  place: string;
}

export interface StopQuery {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** ISO instant for the stop ETA. */
  eta: string;
}

export interface StopForecast extends HourlyWeather {
  id: string;
  name: string;
  eta: string;
  jacketLevel: JacketLevel;
  rainGear: boolean;
  dogNotes: string[];
}

export interface StopWeatherReport {
  stops: StopForecast[];
  limitations: string[];
}

interface NwsPeriod {
  startTime: string;
  endTime: string;
  temperature: number;
  temperatureUnit?: string;
  windSpeed?: string;
  shortForecast?: string;
  probabilityOfPrecipitation?: { value: number | null };
  relativeHumidity?: { value: number | null };
}

interface GridPoint {
  gridId: string;
  gridX: number;
  gridY: number;
  forecastHourly: string;
  place: string;
}

export interface WeatherCache {
  points: Map<string, GridPoint | null>;
  hourly: Map<string, NwsPeriod[]>;
  meteo: Map<string, OpenMeteoHour[]>;
  alerts: Map<string, CorridorAlert[]>;
}

export interface CorridorAlert {
  id: string;
  event: string;
  severity: string;
  headline: string;
  onset: string | null;
  ends: string | null;
}

interface OpenMeteoHour {
  time: string;
  tempF: number;
  feelsLikeF: number;
  windMph: number;
  precipProbability: number | null;
  code: number;
}

export function emptyWeatherCache(): WeatherCache {
  return { points: new Map(), hourly: new Map(), meteo: new Map(), alerts: new Map() };
}

function toF(temp: number, unit?: string): number {
  if (unit === "C" || unit === "degC") return (temp * 9) / 5 + 32;
  return temp;
}

function pointKey(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

function gridKey(grid: GridPoint): string {
  return `${grid.gridId}/${grid.gridX},${grid.gridY}`;
}

export function hourFromPeriods(periods: NwsPeriod[], eta: Date): HourlyWeather | null {
  const time = eta.getTime();
  const period = periods.find((item) => {
    const start = Date.parse(item.startTime);
    const end = Date.parse(item.endTime);
    return Number.isFinite(start) && Number.isFinite(end) && time >= start && time < end;
  });
  if (!period) return null;
  const tempF = toF(period.temperature, period.temperatureUnit);
  const windMph = parseWindMph(period.windSpeed);
  const humidity = period.relativeHumidity?.value ?? null;
  const text = period.shortForecast ?? "";
  const precip = classifyText(text);
  const prob = period.probabilityOfPrecipitation?.value ?? null;
  return {
    tempF,
    feelsLikeF: feelsLikeF(tempF, windMph, humidity),
    windMph,
    precipProbability: prob,
    kind: precip.kind,
    heavy: precip.heavy,
    condition: conditionLabel(precip.kind, precip.heavy, text || "Clear"),
    severity: severityFor(precip.kind, precip.heavy),
    source: "nws",
    place: "",
  };
}

export function hourFromMeteo(hours: OpenMeteoHour[], eta: Date): HourlyWeather | null {
  const key = zonedHourKey(eta);
  const row = hours.find((hour) => hour.time.slice(0, 16) === key);
  if (!row) return null;
  const precip = classifyWmo(row.code);
  const wmoText: Record<number, string> = {
    0: "Clear",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Fog",
    95: "Thunderstorm",
  };
  return {
    tempF: row.tempF,
    feelsLikeF: row.feelsLikeF,
    windMph: row.windMph,
    precipProbability: row.precipProbability,
    kind: precip.kind,
    heavy: precip.heavy,
    condition: conditionLabel(precip.kind, precip.heavy, wmoText[row.code] ?? "Clear"),
    severity: severityFor(precip.kind, precip.heavy),
    source: "open-meteo",
    place: "",
  };
}

async function loadGrid(lat: number, lon: number, cache: WeatherCache, fetcher: Fetcher): Promise<GridPoint | null> {
  const key = pointKey(lat, lon);
  if (cache.points.has(key)) return cache.points.get(key) ?? null;
  try {
    const payload = (await fetchJson(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`, { headers: NWS_HEADERS }, fetcher)) as {
      properties?: {
        gridId?: string;
        gridX?: number;
        gridY?: number;
        forecastHourly?: string;
        relativeLocation?: { properties?: { city?: string; state?: string } };
      };
    };
    const props = payload.properties;
    if (!props?.gridId || props.gridX == null || props.gridY == null || !props.forecastHourly) {
      cache.points.set(key, null);
      return null;
    }
    const city = props.relativeLocation?.properties?.city;
    const state = props.relativeLocation?.properties?.state;
    const grid: GridPoint = {
      gridId: props.gridId,
      gridX: props.gridX,
      gridY: props.gridY,
      forecastHourly: props.forecastHourly,
      place: city ? `${city}${state ? `, ${state}` : ""}` : "",
    };
    cache.points.set(key, grid);
    return grid;
  } catch {
    cache.points.set(key, null);
    return null;
  }
}

async function loadHourly(grid: GridPoint, cache: WeatherCache, fetcher: Fetcher): Promise<NwsPeriod[]> {
  const key = gridKey(grid);
  const cached = cache.hourly.get(key);
  if (cached) return cached;
  try {
    const payload = (await fetchJson(grid.forecastHourly, { headers: NWS_HEADERS }, fetcher)) as {
      properties?: { periods?: NwsPeriod[] };
    };
    const periods = payload.properties?.periods ?? [];
    cache.hourly.set(key, periods);
    return periods;
  } catch {
    cache.hourly.set(key, []);
    return [];
  }
}

function parseMeteo(payload: unknown): OpenMeteoHour[] {
  const hourly = (payload as { hourly?: Record<string, unknown> }).hourly;
  if (!hourly) return [];
  const times = (hourly.time as string[]) ?? [];
  const temps = (hourly.temperature_2m as number[]) ?? [];
  const feels = (hourly.apparent_temperature as number[]) ?? [];
  const pops = (hourly.precipitation_probability as number[]) ?? [];
  const codes = (hourly.weather_code as number[]) ?? [];
  const winds = (hourly.wind_speed_10m as number[]) ?? [];
  return times.map((time, index) => ({
    time,
    tempF: temps[index],
    feelsLikeF: feels[index] ?? temps[index],
    windMph: winds[index] ?? 0,
    precipProbability: pops[index] ?? null,
    code: codes[index] ?? 0,
  }));
}

async function loadMeteo(lat: number, lon: number, eta: Date, cache: WeatherCache, fetcher: Fetcher): Promise<OpenMeteoHour[]> {
  const day = zonedDayKey(eta);
  const key = `${pointKey(lat, lon)}|${day}`;
  const cached = cache.meteo.get(key);
  if (cached) return cached;
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    hourly: "temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    timezone: "America/New_York",
    start_date: day,
    end_date: addCalendarDays(day, 1),
  });
  try {
    const payload = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`, undefined, fetcher);
    const hours = parseMeteo(payload);
    cache.meteo.set(key, hours);
    return hours;
  } catch {
    cache.meteo.set(key, []);
    return [];
  }
}

export async function weatherAt(
  point: LatLon,
  eta: Date,
  deps: { fetcher?: Fetcher; cache?: WeatherCache; placeHint?: string },
): Promise<{ weather: HourlyWeather | null; limitation?: string }> {
  const fetcher = deps.fetcher ?? fetch;
  const cache = deps.cache ?? emptyWeatherCache();
  const grid = await loadGrid(point.lat, point.lon, cache, fetcher);
  let weather: HourlyWeather | null = null;
  let place = deps.placeHint ?? "";
  if (grid) {
    place = place || grid.place;
    const periods = await loadHourly(grid, cache, fetcher);
    weather = hourFromPeriods(periods, eta);
  }
  if (!weather) {
    const hours = await loadMeteo(point.lat, point.lon, eta, cache, fetcher);
    weather = hourFromMeteo(hours, eta);
  }
  if (!weather) {
    return {
      weather: null,
      limitation: `No hourly forecast for ${zonedHourKey(eta)} at ${point.lat.toFixed(2)},${point.lon.toFixed(2)}.`,
    };
  }
  if (!place) place = nearestPoint(point, placeIndex(), 40) ?? "along the route";
  return { weather: { ...weather, place } };
}

export function decorateStop(stop: StopQuery, weather: HourlyWeather, baby: boolean): StopForecast {
  return {
    ...weather,
    id: stop.id,
    name: stop.name,
    eta: stop.eta,
    jacketLevel: jacketLevel(weather.feelsLikeF, baby),
    rainGear: rainGear(weather.precipProbability, weather.kind),
    dogNotes: dogNotes(weather.tempF, weather.kind),
  };
}

export async function forecastStops(
  stops: StopQuery[],
  options?: { baby?: boolean; fetcher?: Fetcher; cache?: WeatherCache },
): Promise<StopWeatherReport> {
  const cache = options?.cache ?? emptyWeatherCache();
  const baby = options?.baby ?? false;
  const limitations: string[] = [];
  const forecasts: StopForecast[] = [];
  for (const stop of stops) {
    const result = await weatherAt({ lat: stop.lat, lon: stop.lon }, new Date(stop.eta), {
      fetcher: options?.fetcher,
      cache,
      placeHint: stop.name,
    });
    if (!result.weather) {
      limitations.push(result.limitation ?? `${stop.name} has no forecast.`);
      continue;
    }
    forecasts.push(decorateStop(stop, result.weather, baby));
  }
  // Nothing reached the phone: fail so the cache keeps the last good forecast.
  if (stops.length > 0 && forecasts.length === 0) throw new Error("No forecast reached the phone");
  return { stops: forecasts, limitations };
}

/** NWS sends test, exercise and draft messages on the live feed; only actual alerts reach the car. */
export function isRealAlert(props: { status?: string; messageType?: string; event?: string } | undefined): boolean {
  if (!props) return false;
  if (props.status && props.status !== "Actual") return false;
  if (props.messageType === "Cancel") return false;
  if (/^test message$/i.test((props.event ?? "").trim())) return false;
  return true;
}

export async function alertsAt(
  point: LatLon,
  cache: WeatherCache,
  fetcher: Fetcher,
): Promise<CorridorAlert[]> {
  const key = pointKey(point.lat, point.lon);
  const cached = cache.alerts.get(key);
  if (cached) return cached;
  try {
    const payload = (await fetchJson(
      `https://api.weather.gov/alerts/active?point=${point.lat.toFixed(4)},${point.lon.toFixed(4)}`,
      { headers: NWS_HEADERS },
      fetcher,
    )) as {
      features?: {
        properties?: {
          id?: string;
          event?: string;
          severity?: string;
          headline?: string;
          onset?: string | null;
          ends?: string | null;
          status?: string;
          messageType?: string;
        };
      }[];
    };
    const alerts: CorridorAlert[] = (payload.features ?? []).filter((feature) => isRealAlert(feature.properties)).map((feature) => {
      const props = feature.properties ?? {};
      return {
        id: props.id ?? props.headline ?? "alert",
        event: props.event ?? "Alert",
        severity: props.severity ?? "Unknown",
        headline: props.headline ?? props.event ?? "Alert",
        onset: props.onset ?? null,
        ends: props.ends ?? null,
      };
    });
    cache.alerts.set(key, alerts);
    return alerts;
  } catch {
    cache.alerts.set(key, []);
    return [];
  }
}

export function dedupeAlerts(groups: CorridorAlert[][]): CorridorAlert[] {
  const seen = new Set<string>();
  const out: CorridorAlert[] = [];
  for (const group of groups) {
    for (const alert of group) {
      if (seen.has(alert.id)) continue;
      seen.add(alert.id);
      out.push(alert);
    }
  }
  return out;
}
