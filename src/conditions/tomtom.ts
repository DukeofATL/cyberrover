import { tomtomKey } from "./env";
import { bboxAreaKm2, haversine, indexLine, routeBoxes, type LineIndex } from "./geo";
import { fetchJson, mapPool, type Fetcher } from "./http";
import { legLinks } from "./links";
import type { BBox, LatLon } from "./types";

const ROUTING = "https://api.tomtom.com/routing/1/calculateRoute";
const INCIDENTS = "https://api.tomtom.com/traffic/services/5/incidentDetails";
/** About 1 km. */
export const INCIDENT_RADIUS_MILES = 1 / 1.609344;

export interface TrafficLegQuery {
  id: string;
  from: LatLon;
  to: LatLon;
  /** ISO time in America/New_York, with the offset. */
  departAt: string;
  waypoints?: LatLon[];
}

export interface RouteIncident {
  id: string;
  category: number;
  description: string;
  delaySeconds: number | null;
  from: string | null;
  to: string | null;
  roadNumbers: string[];
  magnitudeOfDelay: number | null;
  milesFromRoute: number;
}

export interface LegTraffic {
  id: string;
  liveMinutes: number;
  typicalMinutes: number;
  /** Live minus historical typical. Negative means faster than usual. */
  delayMinutes: number;
  freeFlowMinutes: number;
  distanceMiles: number;
  departAt: string;
  arriveAt: string;
  polyline: LatLon[];
  incidents: RouteIncident[];
  links: { google: string; waze: string };
  error?: string;
}

export interface TrafficReport {
  legs: LegTraffic[];
  errors: { legId: string; message: string }[];
}

interface TomTomSummary {
  lengthInMeters?: number;
  travelTimeInSeconds?: number;
  trafficDelayInSeconds?: number;
  noTrafficTravelTimeInSeconds?: number;
  historicTrafficTravelTimeInSeconds?: number;
  departureTime?: string;
  arrivalTime?: string;
}

interface TomTomRoute {
  summary?: TomTomSummary;
  legs?: { summary?: TomTomSummary; points?: { latitude: number; longitude: number }[] }[];
}

interface TomTomIncident {
  properties?: {
    id?: string;
    iconCategory?: number;
    magnitudeOfDelay?: number;
    delay?: number | null;
    from?: string;
    to?: string;
    roadNumbers?: string[];
    events?: { description?: string; code?: number }[];
  };
  geometry?: { type?: string; coordinates?: number[] | number[][] };
}

export function parseRoute(payload: unknown): {
  summary: TomTomSummary;
  polyline: LatLon[];
} {
  const routes = (payload as { routes?: TomTomRoute[] }).routes;
  const route = routes?.[0];
  if (!route?.summary || route.summary.travelTimeInSeconds == null) {
    throw new Error("TomTom route response did not include a travel time");
  }
  const polyline: LatLon[] = [];
  for (const leg of route.legs ?? []) {
    for (const point of leg.points ?? []) {
      polyline.push({ lat: point.latitude, lon: point.longitude });
    }
  }
  return { summary: route.summary, polyline };
}

export function legTrafficFromSummary(query: TrafficLegQuery, summary: TomTomSummary, polyline: LatLon[]): Omit<LegTraffic, "incidents"> {
  const liveSeconds = summary.travelTimeInSeconds ?? 0;
  const typicalSeconds = summary.historicTrafficTravelTimeInSeconds ?? liveSeconds - (summary.trafficDelayInSeconds ?? 0);
  const freeFlowSeconds = summary.noTrafficTravelTimeInSeconds ?? liveSeconds - (summary.trafficDelayInSeconds ?? 0);
  return {
    id: query.id,
    liveMinutes: liveSeconds / 60,
    typicalMinutes: typicalSeconds / 60,
    delayMinutes: (liveSeconds - typicalSeconds) / 60,
    freeFlowMinutes: freeFlowSeconds / 60,
    distanceMiles: (summary.lengthInMeters ?? 0) / 1609.344,
    departAt: summary.departureTime ?? query.departAt,
    arriveAt: summary.arrivalTime ?? query.departAt,
    polyline: polyline.length >= 2 ? polyline : [query.from, query.to],
    links: legLinks(query.from, query.to, query.waypoints),
  };
}

function incidentPoints(geometry: TomTomIncident["geometry"]): LatLon[] {
  if (!geometry?.coordinates) return [];
  const coords = geometry.coordinates;
  if (geometry.type === "Point" && typeof coords[0] === "number") {
    const pair = coords as number[];
    return [{ lon: pair[0], lat: pair[1] }];
  }
  const line = coords as number[][];
  const points = line
    .filter((pair) => Array.isArray(pair) && pair.length >= 2)
    .map((pair) => ({ lon: pair[0], lat: pair[1] }));
  const dense: LatLon[] = [];
  for (let i = 0; i < points.length; i += 1) {
    dense.push(points[i]);
    if (i === 0) continue;
    const gap = haversine(points[i - 1], points[i]);
    const steps = Math.floor(gap / 0.3);
    for (let step = 1; step <= steps; step += 1) {
      const t = step / (steps + 1);
      dense.push({
        lat: points[i - 1].lat + (points[i].lat - points[i - 1].lat) * t,
        lon: points[i - 1].lon + (points[i].lon - points[i - 1].lon) * t,
      });
    }
  }
  return dense;
}

export function incidentsNearRoute(
  payload: unknown,
  polyline: LatLon[],
  radiusMiles = INCIDENT_RADIUS_MILES,
  index: LineIndex = indexLine(polyline),
): RouteIncident[] {
  const features = (payload as { incidents?: TomTomIncident[] }).incidents ?? [];
  const kept: RouteIncident[] = [];
  for (const feature of features) {
    const points = incidentPoints(feature.geometry);
    if (points.length === 0 || polyline.length === 0) continue;
    let miles = Infinity;
    for (const point of points) miles = Math.min(miles, index.within(point, radiusMiles));
    if (miles > radiusMiles) continue;
    const props = feature.properties ?? {};
    const description = props.events?.map((event) => event.description).filter(Boolean).join("; ") || "Incident";
    kept.push({
      id: props.id ?? `${description}:${points[0].lat.toFixed(3)},${points[0].lon.toFixed(3)}`,
      category: props.iconCategory ?? 0,
      description,
      delaySeconds: props.delay ?? null,
      from: props.from ?? null,
      to: props.to ?? null,
      roadNumbers: props.roadNumbers ?? [],
      magnitudeOfDelay: props.magnitudeOfDelay ?? null,
      milesFromRoute: miles,
    });
  }
  const seen = new Set<string>();
  return kept.filter((incident) => {
    if (seen.has(incident.id)) return false;
    seen.add(incident.id);
    return true;
  });
}

function routeUrl(query: TrafficLegQuery, key: string): string {
  const points = [query.from, ...(query.waypoints ?? []), query.to]
    .map((point) => `${point.lat},${point.lon}`)
    .join(":");
  const params = new URLSearchParams({
    key,
    traffic: "true",
    departAt: query.departAt,
    travelMode: "car",
    routeType: "fastest",
    computeTravelTimeFor: "all",
  });
  return `${ROUTING}/${points}/json?${params}`;
}

function incidentUrl(box: BBox, key: string): string {
  const params = new URLSearchParams({
    key,
    bbox: `${box.minLon},${box.minLat},${box.maxLon},${box.maxLat}`,
    fields:
      "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,length,delay,roadNumbers}}}",
    language: "en-US",
  });
  return `${INCIDENTS}?${params}`;
}

export async function fetchTraffic(
  queries: TrafficLegQuery[],
  deps?: { fetcher?: Fetcher; key?: string },
): Promise<TrafficReport> {
  const fetcher = deps?.fetcher ?? fetch;
  const key = tomtomKey(deps?.key);
  const errors: { legId: string; message: string }[] = [];
  const legs = await mapPool(queries, 3, async (query) => {
    try {
      const payload = await fetchJson(routeUrl(query, key), undefined, fetcher);
      const parsed = parseRoute(payload);
      const base = legTrafficFromSummary(query, parsed.summary, parsed.polyline);
      const incidents = await fetchIncidents(parsed.polyline, key, fetcher);
      return { ...base, incidents };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ legId: query.id, message });
      return {
        ...legTrafficFromSummary(
          query,
          { travelTimeInSeconds: 0, historicTrafficTravelTimeInSeconds: 0, lengthInMeters: 0 },
          [query.from, query.to],
        ),
        liveMinutes: Number.NaN,
        typicalMinutes: Number.NaN,
        delayMinutes: Number.NaN,
        incidents: [],
        error: message,
      };
    }
  });
  return { legs, errors };
}

async function fetchIncidents(polyline: LatLon[], key: string, fetcher: Fetcher): Promise<RouteIncident[]> {
  const boxes = routeBoxes(polyline).filter((box) => bboxAreaKm2(box) <= 10000);
  const index = indexLine(polyline);
  const batches = await mapPool(boxes, 3, async (box) => {
    try {
      const payload = await fetchJson(incidentUrl(box, key), undefined, fetcher);
      return incidentsNearRoute(payload, polyline, INCIDENT_RADIUS_MILES, index);
    } catch {
      return [];
    }
  });
  const seen = new Set<string>();
  const merged: RouteIncident[] = [];
  for (const batch of batches) {
    for (const incident of batch) {
      if (seen.has(incident.id)) continue;
      seen.add(incident.id);
      merged.push(incident);
    }
  }
  return merged;
}
