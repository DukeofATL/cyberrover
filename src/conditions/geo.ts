import type { BBox, LatLon } from "./types";

const EARTH_MILES = 3958.7613;
const KM_PER_DEG = 111.195;
/** TomTom incident boxes must stay under 10,000 km². */
export const MAX_INCIDENT_BOX_KM2 = 8000;
export const KM_PER_MILE = 1.609344;

export function haversine(a: LatLon, b: LatLon): number {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dp = ((b.lat - a.lat) * Math.PI) / 180;
  const dl = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function polylineMiles(points: LatLon[]): number {
  let miles = 0;
  for (let i = 1; i < points.length; i += 1) miles += haversine(points[i - 1], points[i]);
  return miles;
}

export function interpolate(a: LatLon, b: LatLon, t: number): LatLon {
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

export interface MilePoint extends LatLon {
  miles: number;
}

/** Points about every `everyMiles`, always including the start and the end. */
export function samplePolyline(points: LatLon[], everyMiles = 25): MilePoint[] {
  if (points.length === 0) return [];
  const out: MilePoint[] = [{ ...points[0], miles: 0 }];
  if (points.length === 1) return out;
  let walked = 0;
  let nextAt = everyMiles;
  for (let i = 1; i < points.length; i += 1) {
    const seg = haversine(points[i - 1], points[i]);
    if (seg === 0) continue;
    while (walked + seg >= nextAt - 1e-6) {
      const t = (nextAt - walked) / seg;
      const point = interpolate(points[i - 1], points[i], Math.min(1, Math.max(0, t)));
      out.push({ ...point, miles: nextAt });
      nextAt += everyMiles;
    }
    walked += seg;
  }
  const last = out[out.length - 1];
  if (walked - last.miles > 0.05) out.push({ ...points[points.length - 1], miles: walked });
  return out;
}

export function distanceToSegment(point: LatLon, a: LatLon, b: LatLon): number {
  const latScale = 69.093;
  const lonScale = latScale * Math.cos((point.lat * Math.PI) / 180);
  const bx = (b.lon - a.lon) * lonScale;
  const by = (b.lat - a.lat) * latScale;
  const px = (point.lon - a.lon) * lonScale;
  const py = (point.lat - a.lat) * latScale;
  const len2 = bx * bx + by * by;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
  return haversine(point, { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
}

export function distanceToPolyline(point: LatLon, line: LatLon[]): number {
  if (line.length === 0) return Infinity;
  if (line.length === 1) return haversine(point, line[0]);
  let best = Infinity;
  for (let i = 1; i < line.length; i += 1) best = Math.min(best, distanceToSegment(point, line[i - 1], line[i]));
  return best;
}

/**
 * A road line bucketed into small grid cells, so "how far is this point from the road" looks only at
 * the few segments nearby instead of every point on a route that can run to tens of thousands.
 * `within` returns the exact distance when the road is within `maxMiles`, and Infinity otherwise.
 */
export interface LineIndex {
  within(point: LatLon, maxMiles: number): number;
}

const CELL_DEG = 0.01;

export function indexLine(line: LatLon[]): LineIndex {
  const cells = new Map<number, number[]>();
  const key = (x: number, y: number) => x * 100_000 + y;
  const add = (x: number, y: number, seg: number) => {
    const k = key(x, y);
    const list = cells.get(k);
    if (list) list.push(seg);
    else cells.set(k, [seg]);
  };
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1];
    const b = line[i];
    const x0 = Math.floor(Math.min(a.lon, b.lon) / CELL_DEG);
    const x1 = Math.floor(Math.max(a.lon, b.lon) / CELL_DEG);
    const y0 = Math.floor(Math.min(a.lat, b.lat) / CELL_DEG);
    const y1 = Math.floor(Math.max(a.lat, b.lat) / CELL_DEG);
    for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) add(x, y, i);
  }
  return {
    within(point, maxMiles) {
      if (line.length === 0) return Infinity;
      if (line.length === 1) {
        const d = haversine(point, line[0]);
        return d <= maxMiles ? d : Infinity;
      }
      // Pad generously: a degree of longitude shrinks with latitude, and cells are coarse.
      const latPad = (maxMiles / 69) * 1.1;
      const lonPad = latPad / Math.max(0.2, Math.cos((point.lat * Math.PI) / 180));
      const x0 = Math.floor((point.lon - lonPad) / CELL_DEG);
      const x1 = Math.floor((point.lon + lonPad) / CELL_DEG);
      const y0 = Math.floor((point.lat - latPad) / CELL_DEG);
      const y1 = Math.floor((point.lat + latPad) / CELL_DEG);
      let best = Infinity;
      for (let x = x0; x <= x1; x += 1) {
        for (let y = y0; y <= y1; y += 1) {
          const list = cells.get(key(x, y));
          if (!list) continue;
          for (const seg of list) {
            const d = distanceToSegment(point, line[seg - 1], line[seg]);
            if (d < best) best = d;
          }
        }
      }
      return best <= maxMiles ? best : Infinity;
    },
  };
}

export function bboxAreaKm2(box: BBox): number {
  const mid = (((box.minLat + box.maxLat) / 2) * Math.PI) / 180;
  const height = Math.abs(box.maxLat - box.minLat) * KM_PER_DEG;
  const width = Math.abs(box.maxLon - box.minLon) * KM_PER_DEG * Math.cos(mid);
  return height * width;
}

function pointBox(point: LatLon, padDeg: number): BBox {
  return {
    minLat: point.lat - padDeg,
    maxLat: point.lat + padDeg,
    minLon: point.lon - padDeg,
    maxLon: point.lon + padDeg,
  };
}

function unionBox(a: BBox, b: BBox): BBox {
  return {
    minLat: Math.min(a.minLat, b.minLat),
    maxLat: Math.max(a.maxLat, b.maxLat),
    minLon: Math.min(a.minLon, b.minLon),
    maxLon: Math.max(a.maxLon, b.maxLon),
  };
}

/**
 * Cover a polyline with boxes TomTom will accept.
 * One Florida-to-Connecticut box is far over the 10,000 km² incident limit.
 */
export function routeBoxes(points: LatLon[], padDeg = 0.08): BBox[] {
  if (points.length === 0) return [];
  const boxes: BBox[] = [];
  let box = pointBox(points[0], padDeg);
  for (const point of points) {
    const grown = unionBox(box, pointBox(point, padDeg));
    if (bboxAreaKm2(grown) > MAX_INCIDENT_BOX_KM2) {
      boxes.push(box);
      box = pointBox(point, padDeg);
    } else {
      box = grown;
    }
  }
  boxes.push(box);
  return boxes;
}

export function nearestPoint(target: LatLon, places: { point: LatLon; name: string }[], withinMiles: number): string | null {
  let best: { name: string; miles: number } | null = null;
  for (const place of places) {
    const miles = haversine(target, place.point);
    if (miles <= withinMiles && (!best || miles < best.miles)) best = { name: place.name, miles };
  }
  return best?.name ?? null;
}
