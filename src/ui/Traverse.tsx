import type { ReactElement } from "react";
import { BYPASS_VIA, DAY_ORDER, formatClock, type DayId } from "../engine";
import type { LatLon } from "../conditions/types";
import type { DaySchedule } from "../rover/schedule";
import type { TrackReading } from "../rover/tracking";
import { SOL } from "./parts";

const W = 360;
const H = 720;
const BOUNDS = { minLat: 25.9, maxLat: 41.9, minLon: -81.6, maxLon: -72.4 };
const NORTH: DayId[] = ["WED", "THU", "FRI"];
const RETURN_SHIFT = 7;

/**
 * Simplified Atlantic coastline, Miami to Connecticut, as lat/lon pairs. Land is everything
 * west of this line. Accurate to a few miles, which is all an overview map needs.
 */
const COAST: [number, number][] = [
  [24.5, -83], [24.5, -80.2], [25.77, -80.13], [26.12, -80.1], [26.32, -80.07], [26.71, -80.03], [26.95, -80.07],
  [27.2, -80.17], [27.64, -80.36], [28.08, -80.57], [28.45, -80.53], [28.8, -80.75], [29.03, -80.92], [29.21, -81.0],
  [29.89, -81.29], [30.29, -81.39], [30.67, -81.44], [31.15, -81.37], [31.6, -81.17], [32.0, -80.85], [32.2, -80.7],
  [32.5, -80.3], [32.75, -79.87], [33.0, -79.5], [33.35, -79.18], [33.7, -78.87], [33.85, -78.4], [33.85, -77.96],
  [34.2, -77.8], [34.6, -77.1], [34.65, -76.53], [35.05, -76.1], [35.25, -75.53], [35.95, -75.62], [36.5, -75.85],
  [36.85, -75.98], [37.0, -76.3], [37.5, -76.3], [38.3, -76.4], [39.2, -76.45], [39.55, -76.05], [38.9, -76.2],
  [38.0, -75.95], [37.15, -75.95], [37.55, -75.6], [37.93, -75.38], [38.33, -75.08], [38.8, -75.09], [39.3, -75.4],
  [39.7, -75.55], [39.4, -75.2], [38.93, -74.9], [39.36, -74.42], [39.76, -74.1], [40.1, -74.03], [40.46, -74.0],
  [40.5, -74.25], [40.6, -74.05], [40.7, -74.02], [40.8, -73.85], [40.88, -73.75], [41.0, -73.6], [41.08, -73.4],
  [41.15, -73.2], [41.22, -73.05], [41.27, -72.9], [41.28, -72.6], [41.27, -72.3], [42.5, -72.0], [42.5, -83],
];
const LONG_ISLAND: [number, number][] = [
  [40.58, -73.95], [40.6, -73.6], [40.65, -73.2], [40.75, -72.8], [40.82, -72.3], [41.0, -72.3], [40.97, -72.7],
  [40.95, -73.05], [40.9, -73.4], [40.85, -73.7], [40.75, -73.9],
];
const STATES: { t: string; lat: number; lon: number }[] = [
  { t: "FL", lat: 28.3, lon: -81.35 },
  { t: "GA", lat: 31.9, lon: -81.45 },
  { t: "SC", lat: 33.7, lon: -80.6 },
  { t: "NC", lat: 35.5, lon: -78.7 },
  { t: "VA", lat: 37.4, lon: -77.8 },
  { t: "MD", lat: 39.45, lon: -77.1 },
  { t: "DE", lat: 38.9, lon: -75.55 },
  { t: "NJ", lat: 39.55, lon: -74.75 },
  { t: "CT", lat: 41.62, lon: -72.75 },
];

function xy(p: LatLon): [number, number] {
  const midLat = ((BOUNDS.minLat + BOUNDS.maxLat) / 2) * (Math.PI / 180);
  const lonSpan = (BOUNDS.maxLon - BOUNDS.minLon) * Math.cos(midLat);
  const latSpan = BOUNDS.maxLat - BOUNDS.minLat;
  const scale = Math.min((W - 40) / lonSpan, (H - 40) / latSpan);
  const x = 20 + (p.lon - BOUNDS.minLon) * Math.cos(midLat) * scale + ((W - 40) - lonSpan * scale) / 2;
  const y = 20 + (BOUNDS.maxLat - p.lat) * scale;
  return [x, y];
}

function path(points: LatLon[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${xy(p)[0].toFixed(1)},${xy(p)[1].toFixed(1)}`).join(" ");
}

function shape(pairs: [number, number][]): string {
  return `${path(pairs.map(([lat, lon]) => ({ lat, lon })))} Z`;
}

/** Point along a schedule's outline at a mile mark. */
function pointAtMile(schedule: DaySchedule, mile: number): LatLon {
  const { line, lineMiles } = schedule;
  for (let i = 1; i < line.length; i += 1) {
    if (mile <= lineMiles[i]) {
      const span = lineMiles[i] - lineMiles[i - 1];
      const t = span > 0 ? (mile - lineMiles[i - 1]) / span : 0;
      return { lat: line[i - 1].lat + (line[i].lat - line[i - 1].lat) * t, lon: line[i - 1].lon + (line[i].lon - line[i - 1].lon) * t };
    }
  }
  return line[line.length - 1];
}

/** A small ringed planet: the map's mark for home, overnights and Bethany. */
function Planet({ x, y, r, big }: { x: number; y: number; r: number; big?: boolean }) {
  return (
    <g>
      {big && <circle cx={x} cy={y} r={r + 7} fill="url(#trv-halo)" />}
      <circle cx={x} cy={y} r={r} fill="url(#trv-planet)" />
      <ellipse cx={x} cy={y} rx={r * 2} ry={r * 0.55} fill="none" stroke="url(#trv-ring)" strokeWidth={1.4} transform={`rotate(-14 ${x} ${y})`} />
      <path
        d={`M${x - r * 2} ${y} A ${r * 2} ${r * 0.55} 0 0 0 ${x + r * 2} ${y}`}
        fill="none"
        stroke="url(#trv-ring)"
        strokeWidth={1.6}
        transform={`rotate(-14 ${x} ${y})`}
      />
    </g>
  );
}

function hours(minutes: number): string {
  return `${Math.round(minutes / 6) / 10}`;
}

export function Traverse(props: {
  schedules: Record<DayId, DaySchedule>;
  activeDay: DayId;
  reading: TrackReading | null;
  gpsPoint: LatLon | null;
  route: "I95" | "BYPASS";
  onPickDay: (day: DayId) => void;
}) {
  const { schedules, activeDay, reading } = props;
  const activeIndex = DAY_ORDER.indexOf(activeDay);
  const sum = (ids: DayId[], f: (s: DaySchedule) => number) => ids.reduce((acc, id) => acc + f(schedules[id]), 0);
  const back = DAY_ORDER.filter((id) => !NORTH.includes(id));
  const charges = (s: DaySchedule) => s.stops.filter((stop) => stop.kind === "charge" || stop.kind === "work").length;

  const ticks: ReactElement[] = [];
  for (let lat = 27; lat <= 41; lat += 2) {
    const [, y] = xy({ lat, lon: BOUNDS.minLon });
    ticks.push(
      <g key={`lt${lat}`}>
        <line x1={W - 14} x2={W} y1={y} y2={y} stroke="var(--line-hi)" strokeWidth={1} />
        <text x={W - 17} y={y + 3} fontSize={9} fill="var(--text-3)" fontFamily="var(--font-mono)" textAnchor="end">
          {lat}°
        </text>
      </g>,
    );
  }

  return (
    <div className="screen">
      <section className="panel hero mission-strip" aria-label="Mission totals">
        <div className="stat">
          <span className="k">NORTH</span>
          <span className="v">{Math.round(sum(NORTH, (s) => s.totalMiles)).toLocaleString()}</span>
          <span className="s">mi · {hours(sum(NORTH, (s) => s.day.driveMinutes.likely))} h driving</span>
        </div>
        <div className="stat">
          <span className="k">RETURN</span>
          <span className="v">{Math.round(sum(back, (s) => s.totalMiles)).toLocaleString()}</span>
          <span className="s">mi · {hours(sum(back, (s) => s.day.driveMinutes.likely))} h driving</span>
        </div>
        <div className="stat">
          <span className="k">CHARGES</span>
          <span className="v">{sum(DAY_ORDER, charges)}</span>
          <span className="s">stops, both ways</span>
        </div>
      </section>

      <section className="panel traverse" aria-label="Traverse map">
        <div className="row">
          <span className="label">Traverse</span>
          <span className="legend">
            <i className="sw north" /> North <i className="sw south" /> Return <i className="sw done" /> Driven
          </span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Route from Deerfield Beach to Bethany with overnight stops">
          <defs>
            <linearGradient id="trv-land" x1="0" y1="1" x2="0.3" y2="0">
              <stop offset="0" stopColor="#141b3c" />
              <stop offset="1" stopColor="#1a2250" />
            </linearGradient>
            <radialGradient id="trv-sea" cx="85%" cy="45%" r="70%">
              <stop offset="0" stopColor="rgba(94,200,255,0.10)" />
              <stop offset="1" stopColor="rgba(94,200,255,0)" />
            </radialGradient>
            <linearGradient id="trv-north" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="var(--accent)" />
              <stop offset="1" stopColor="#c9c0ff" />
            </linearGradient>
            <radialGradient id="trv-planet" cx="35%" cy="30%" r="75%">
              <stop offset="0" stopColor="#fff0c8" />
              <stop offset="0.5" stopColor="var(--planet)" />
              <stop offset="1" stopColor="#b4602f" />
            </radialGradient>
            <linearGradient id="trv-ring" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--charge)" />
              <stop offset="1" stopColor="var(--accent)" />
            </linearGradient>
            <radialGradient id="trv-halo">
              <stop offset="0" stopColor="rgba(243,207,139,0.35)" />
              <stop offset="1" stopColor="rgba(243,207,139,0)" />
            </radialGradient>
            <filter id="trv-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <rect width={W} height={H} fill="url(#trv-sea)" />
          <path d={shape(COAST)} fill="url(#trv-land)" stroke="rgba(94,200,255,0.45)" strokeWidth={1} strokeLinejoin="round" />
          <path d={shape(LONG_ISLAND)} fill="url(#trv-land)" stroke="rgba(94,200,255,0.45)" strokeWidth={1} strokeLinejoin="round" />
          {STATES.map((s) => {
            const [x, y] = xy({ lat: s.lat, lon: s.lon });
            return (
              <text key={s.t} x={x} y={y} fontSize={11} fill="rgba(170,179,216,0.35)" fontFamily="var(--font-display)" fontWeight={700} letterSpacing="0.2em" textAnchor="middle">
                {s.t}
              </text>
            );
          })}
          {ticks}

          {DAY_ORDER.map((id) => {
            const s = schedules[id];
            const north = NORTH.includes(id);
            const done = DAY_ORDER.indexOf(id) < activeIndex;
            const shift = north ? 0 : RETURN_SHIFT;
            return (
              <g key={id} onClick={() => props.onPickDay(id)} className="trv-day">
                {/* Wide invisible stroke so the route is easy to tap. */}
                <path d={path(s.line)} fill="none" stroke="transparent" strokeWidth={18} transform={`translate(${shift},0)`} />
                <path
                  d={path(s.line)}
                  fill="none"
                  stroke={done ? "var(--ring)" : north ? "url(#trv-north)" : "var(--info)"}
                  strokeOpacity={done ? 1 : north ? 0.95 : 0.75}
                  strokeWidth={done ? 3.4 : north ? 2.4 : 1.8}
                  strokeDasharray={done || north ? undefined : "5 5"}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter={north || done ? "url(#trv-glow)" : undefined}
                  transform={`translate(${shift},0)`}
                />
                {s.stops
                  .filter((stop) => (stop.kind === "charge" || stop.kind === "work") && stop.point)
                  .map((stop) => {
                    const [x, y] = xy(stop.point!);
                    return (
                      <g key={stop.id}>
                        <circle cx={x + shift} cy={y} r={5.5} fill="var(--charge)" opacity={0.18} />
                        <circle cx={x + shift} cy={y} r={2.6} fill="var(--charge)" />
                      </g>
                    );
                  })}
              </g>
            );
          })}

          {reading?.onRoute && (
            <path
              d={path([
                ...schedules[activeDay].line.filter((_, i) => schedules[activeDay].lineMiles[i] <= reading.mile),
                pointAtMile(schedules[activeDay], reading.mile),
              ])}
              fill="none"
              stroke="var(--ring)"
              strokeWidth={3.6}
              strokeLinecap="round"
              filter="url(#trv-glow)"
            />
          )}

          {(() => {
            if (props.route !== "BYPASS") return null;
            const [x, y] = xy({ lat: BYPASS_VIA.lat, lon: BYPASS_VIA.lon });
            return (
              <g>
                <rect x={x - 4} y={y - 4} width={8} height={8} rx={1.5} fill="var(--bg-0)" stroke="var(--charge)" strokeWidth={1.5} transform={`rotate(45 ${x} ${y})`} />
                <text x={x - 9} y={y + 16} fontSize={9.5} fill="var(--charge)" fontFamily="var(--font-mono)" textAnchor="end" letterSpacing="0.08em" paintOrder="stroke" stroke="var(--bg-0)" strokeWidth={3}>
                  TAPPAN ZEE
                </text>
              </g>
            );
          })()}

          {NORTH.map((id) => {
            const s = schedules[id];
            const first = s.stops[0];
            const last = s.stops[s.stops.length - 1];
            const ends = id === "WED" ? [first, last] : [last];
            return ends.map((stop) => {
              const [x, y] = xy(stop.point!);
              const label = stop.name.replace(/^Home \(|\)$/g, "");
              const endpoint = (id === "WED" && stop === first) || id === "FRI";
              const left = x > W - 130;
              const tx = left ? x - 16 : x + 16;
              // Bethany sits in the top corner beside the bridge, so its label rides above the pin.
              const ty = id === "FRI" ? y - 18 : y;
              const anchor = left ? "end" : "start";
              return (
                <g key={`${id}-${stop.id}`}>
                  <Planet x={x} y={y} r={endpoint ? 6 : 4.5} big={endpoint} />
                  <text x={tx} y={ty + 1} fontSize={11} fontWeight={600} fill="var(--text-1)" fontFamily="var(--font-ui)" textAnchor={anchor} paintOrder="stroke" stroke="var(--bg-0)" strokeWidth={3}>
                    {label.length > 26 ? `${label.slice(0, 25)}…` : label}
                  </text>
                  <text x={tx} y={ty + 14} fontSize={9.5} fill="var(--ring)" fontFamily="var(--font-mono)" textAnchor={anchor} paintOrder="stroke" stroke="var(--bg-0)" strokeWidth={3}>
                    {id === "WED" && stop === first ? `${SOL.WED} · ${formatClock(s.day.departAbs)}` : `${SOL[id]} · ${formatClock(stop.arriveAbs)}`}
                  </text>
                </g>
              );
            });
          })}

          {props.gpsPoint &&
            (() => {
              const [x, y] = xy(props.gpsPoint);
              return (
                <g className="trv-rover">
                  <circle cx={x} cy={y} r={14} fill="none" stroke="var(--accent)" strokeWidth={1.5} className="pulse" />
                  <circle cx={x} cy={y} r={5} fill="var(--accent)" stroke="var(--text-1)" strokeWidth={1.6} />
                </g>
              );
            })()}
        </svg>
        <p className="note">Routes trace the planned stops, not road geometry. Tap a route to open its day. Cyan dots are charge stops.</p>
      </section>
    </div>
  );
}
