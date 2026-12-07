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

function star(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `M${pts.join(" L")} Z`;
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
  const grid: ReactElement[] = [];
  for (let lat = 26; lat <= 41; lat += 1) {
    const [, y] = xy({ lat, lon: BOUNDS.minLon });
    grid.push(<line key={`la${lat}`} x1={0} x2={W} y1={y} y2={y} stroke="var(--grid)" strokeWidth={1} />);
    if (lat % 3 === 0)
      grid.push(
        <text key={`lt${lat}`} x={W - 4} y={y - 3} fontSize={10} fill="var(--text-3)" fontFamily="var(--font-mono)" textAnchor="end">
          {lat}°N
        </text>,
      );
  }
  for (let lon = -81; lon <= -73; lon += 1) {
    const [x] = xy({ lat: BOUNDS.minLat, lon });
    grid.push(<line key={`lo${lon}`} y1={0} y2={H} x1={x} x2={x} stroke="var(--grid)" strokeWidth={1} />);
  }

  return (
    <div className="screen">
      <section className="panel traverse" aria-label="Traverse map">
        <div className="row">
          <span className="label">Traverse</span>
          <span className="legend">
            <i className="sw north" /> North <i className="sw south" /> Return <i className="sw done" /> Driven
          </span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Route from Deerfield Beach to Bethany with overnight stops">
          {grid}
          {DAY_ORDER.map((id) => {
            const s = schedules[id];
            const north = NORTH.includes(id);
            const idx = DAY_ORDER.indexOf(id);
            const done = idx < activeIndex;
            return (
              <g key={id} onClick={() => props.onPickDay(id)}>
                <path
                  d={path(s.line)}
                  fill="none"
                  stroke={done ? "var(--mars)" : north ? "var(--text-1)" : "var(--info)"}
                  strokeOpacity={north ? 0.85 : 0.7}
                  strokeWidth={done ? 3 : 1.6}
                  strokeDasharray={done ? undefined : "5 5"}
                  transform={north ? undefined : "translate(6,0)"}
                />
                {s.stops
                  .filter((stop) => stop.kind === "charge" && stop.point)
                  .map((stop) => {
                    const [x, y] = xy(stop.point!);
                    return <circle key={stop.id} cx={x + (north ? 0 : 6)} cy={y} r={3} fill="var(--charge)" opacity={0.9} />;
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
              stroke="var(--mars)"
              strokeWidth={3.2}
            />
          )}
          {NORTH.map((id) => {
            const s = schedules[id];
            const first = s.stops[0];
            const last = s.stops[s.stops.length - 1];
            const ends = id === "WED" ? [first, last] : [last];
            return ends.map((stop) => {
              const [x, y] = xy(stop.point!);
              const label = stop.name.replace(/^Home \(|\)$/g, "");
              return (
                <g key={`${id}-${stop.id}`}>
                  <path d={star(x, y, 7)} fill="var(--mars)" stroke="var(--bg-0)" strokeWidth={1} />
                  <text x={x > W - 120 ? x - 10 : x + 10} y={y + 4} fontSize={10.5} fill="var(--text-1)" fontFamily="var(--font-ui)" textAnchor={x > W - 120 ? "end" : "start"}>
                    {label.length > 28 ? `${label.slice(0, 27)}…` : label}
                  </text>
                  <text x={x > W - 120 ? x - 10 : x + 10} y={y + 16} fontSize={9} fill="var(--text-3)" fontFamily="var(--font-mono)" textAnchor={x > W - 120 ? "end" : "start"}>
                    {id === "WED" && stop === first ? `${SOL.WED} ${formatClock(s.day.departAbs)}` : `${SOL[id]} ${formatClock(stop.arriveAbs)}`}
                  </text>
                </g>
              );
            });
          })}
          {(() => {
            if (props.route !== "BYPASS") return null;
            const bridge = { lat: BYPASS_VIA.lat, lon: BYPASS_VIA.lon };
            const [x, y] = xy(bridge);
            return (
              <g>
                <rect x={x - 3.5} y={y - 3.5} width={7} height={7} fill="none" stroke="var(--info)" strokeWidth={1.5} />
                <text x={x - 8} y={y + 4} fontSize={10} fill="var(--info)" fontFamily="var(--font-mono)" textAnchor="end">
                  TAPPAN ZEE
                </text>
              </g>
            );
          })()}
          {props.gpsPoint && (() => {
            const [x, y] = xy(props.gpsPoint);
            return (
              <g>
                <circle cx={x} cy={y} r={9} fill="var(--mars)" opacity={0.25} />
                <circle cx={x} cy={y} r={4.5} fill="var(--mars)" stroke="var(--bg-0)" strokeWidth={1.4} />
              </g>
            );
          })()}
        </svg>
        <p className="note">Outline through the planned stops, not road geometry. Tap a route to open its day.</p>
      </section>
    </div>
  );
}
