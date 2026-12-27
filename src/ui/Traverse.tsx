import { lettersInShownOrder, shownLetter } from "./letters";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BYPASS_VIA, DAY_ORDER, SHORT_PLACE, choiceNode, formatClock, formatHours, formatHoursUnit, type ChoiceDayId, type DayId, type Letter } from "../engine";
import { nodePoint } from "../conditions/graph";
import { CHOICE_DAYS } from "../state/whatIf";
import type { LatLon } from "../conditions/types";
import { scheduleTone, type DaySchedule } from "../rover/schedule";
import type { TrackReading } from "../rover/tracking";
import { Icon, Patch, RoverRing, SOL, StatusPill, type IconName } from "./parts";
import { shortStop, townOf } from "./BatteryRoute";
import { clockParts } from "./Today";

const W = 340;
const DAY_H = 520;
const TRIP_H = 720;
const NORTH: DayId[] = ["WED", "THU", "FRI"];
const RETURN_SHIFT = 7;
/** Screen pixels from one stop card to the next: a card stands about 48 px tall, plus a gap. */
const CARD_STEP = 54;
/** Screen pixels between the centers of two what-if rings, so their 44 px tap targets stay apart. */
const RING_STEP = 42;
const WHOLE = { minLat: 25.9, maxLat: 41.9, minLon: -81.6, maxLon: -72.4 };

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

type Proj = (p: LatLon) => [number, number];

/** An equirectangular projection that fits the bounds into a box, centered. */
function projector(b: typeof WHOLE, box: { x: number; y: number; w: number; h: number }): Proj {
  const k = Math.cos((((b.minLat + b.maxLat) / 2) * Math.PI) / 180);
  const lonSpan = (b.maxLon - b.minLon) * k;
  const latSpan = b.maxLat - b.minLat;
  const scale = Math.min(box.w / lonSpan, box.h / latSpan);
  const ox = box.x + (box.w - lonSpan * scale) / 2;
  const oy = box.y + (box.h - latSpan * scale) / 2;
  return (p) => [ox + (p.lon - b.minLon) * k * scale, oy + (b.maxLat - p.lat) * scale];
}

function pathOf(points: LatLon[], xy: Proj): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${xy(p)[0].toFixed(1)},${xy(p)[1].toFixed(1)}`).join(" ");
}

function shape(pairs: [number, number][], xy: Proj): string {
  return `${pathOf(pairs.map(([lat, lon]) => ({ lat, lon })), xy)} Z`;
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

function Land({ xy }: { xy: Proj }) {
  return (
    <>
      <path d={shape(COAST, xy)} fill="var(--panel)" stroke="var(--line-hi)" strokeWidth={1} strokeLinejoin="round" />
      <path d={shape(LONG_ISLAND, xy)} fill="var(--panel)" stroke="var(--line-hi)" strokeWidth={1} strokeLinejoin="round" />
      {STATES.map((s) => {
        const [x, y] = xy({ lat: s.lat, lon: s.lon });
        return (
          <text key={s.t} x={x} y={y} fontSize={11} fill="var(--text-3)" fillOpacity={0.5} fontFamily="var(--font-mono)" letterSpacing="0.2em" textAnchor="middle">
            {s.t}
          </text>
        );
      })}
    </>
  );
}

/** Where you are: the Rover mark riding the route, its ring light running three laps each time your spot updates. */
const ROVER_W = 64;
const ROVER_H = (ROVER_W * 45.74) / 180.23;

/** The marker's pill, in map units, so labels can keep clear of it. */
function roverBox([x, y]: [number, number]): { x0: number; x1: number; y0: number; y1: number } {
  return { x0: x - ROVER_W / 2 - 6, x1: x + ROVER_W / 2 + 6, y0: y - ROVER_H / 2 - 9, y1: y + ROVER_H / 2 + 5 };
}

function Rover({ xy, point }: { xy: Proj; point: LatLon }) {
  const [x, y] = xy(point);
  const w = ROVER_W;
  const h = ROVER_H;
  return (
    <g className="trv-rover">
      <rect x={x - w / 2 - 6} y={y - h / 2 - 9} width={w + 12} height={h + 14} rx={(h + 14) / 2} fill="var(--bg-0)" stroke="var(--line-hi)" strokeWidth={1.2} />
      <Patch key={`${point.lat.toFixed(2)},${point.lon.toFixed(2)}`} master="large" className="mk" orbit={3} place={{ x: x - w / 2, y: y - h / 2 - 2, width: w }} />
    </g>
  );
}

type Spot = { x: number; y: number; r: number };

/**
 * The Tappan Zee marker. Its label takes the first corner that keeps clear of the stop circles and
 * rings in `avoid` and stays left of `maxX`; with no clear corner it drops out and the marker stays.
 */
function Bridge({ xy, route, avoid = [], maxX = W }: { xy: Proj; route: "I95" | "BYPASS"; avoid?: Spot[]; maxX?: number }) {
  if (route !== "BYPASS") return null;
  const [x, y] = xy({ lat: BYPASS_VIA.lat, lon: BYPASS_VIA.lon });
  const width = 68;
  // [text x, baseline y, anchor]: below left first, as it always sat, then the other corners and sides.
  const spots: [number, number, "end" | "start"][] = [
    [x - 9, y + 16, "end"],
    [x + 9, y + 16, "start"],
    [x - 9, y - 8, "end"],
    [x + 9, y - 8, "start"],
    [x - 11, y + 4, "end"],
    [x + 11, y + 4, "start"],
  ];
  const clear = ([tx, ty, anchor]: [number, number, "end" | "start"]) => {
    const x0 = anchor === "end" ? tx - width : tx;
    const x1 = x0 + width;
    const y0 = ty - 8;
    const y1 = ty + 2;
    if (x0 < 2 || x1 > maxX) return false;
    return avoid.every((c) => {
      const nx = Math.max(x0, Math.min(c.x, x1));
      const ny = Math.max(y0, Math.min(c.y, y1));
      return Math.hypot(c.x - nx, c.y - ny) > c.r + 2;
    });
  };
  const label = avoid.length === 0 ? spots[0] : spots.find(clear);
  return (
    <g>
      <rect x={x - 4} y={y - 4} width={8} height={8} rx={1.5} fill="var(--bg-0)" stroke="var(--charge)" strokeWidth={1.5} transform={`rotate(45 ${x} ${y})`} />
      {label && (
        <text x={label[0]} y={label[1]} fontSize={10} fill="var(--charge)" fontFamily="var(--font-mono)" textAnchor={label[2]} letterSpacing="0.08em" paintOrder="stroke" stroke="var(--bg-0)" strokeWidth={3}>
          TAPPAN ZEE
        </text>
      )}
    </g>
  );
}

function Driven({ xy, schedule, reading }: { xy: Proj; schedule: DaySchedule; reading: TrackReading }) {
  return (
    <path
      d={pathOf([...schedule.line.filter((_, i) => schedule.lineMiles[i] <= reading.mile), pointAtMile(schedule, reading.mile)], xy)}
      fill="none"
      stroke="var(--text-1)"
      strokeWidth={4}
      strokeLinecap="round"
    />
  );
}

/** The what-if layer's controls on the map. */
export interface WhatIfLayer {
  /** True while the map shows the what-if. */
  on: boolean;
  /** True when a what-if that differs from the plan is saved but hidden. */
  saved: boolean;
  onToggle: () => void;
  /** Where each night ends in the what-if. */
  picks: Record<ChoiceDayId, Letter>;
  driven: ReadonlySet<DayId>;
  onPick: (day: ChoiceDayId, letter: Letter) => void;
  /** A stop card was tapped: show that day in the sheet. */
  onOpenDay: () => void;
}

const LETTERS: Letter[] = ["A", "B", "C"];

function isChoiceDay(id: DayId): id is ChoiceDayId {
  return (CHOICE_DAYS as DayId[]).includes(id);
}

export function Traverse(props: {
  schedules: Record<DayId, DaySchedule>;
  /** The plan's own schedules, drawn faint under the what-if. */
  planSchedules?: Record<DayId, DaySchedule>;
  /** The day the strip above has picked. */
  dayId: DayId;
  /** The day tracking is reading. */
  activeDay: DayId;
  reading: TrackReading | null;
  gpsPoint: LatLon | null;
  route: "I95" | "BYPASS";
  onPickDay: (day: DayId) => void;
  /** True while the map shows the what-if instead of the plan. */
  sandbox?: boolean;
  whatIf?: WhatIfLayer;
  /** Pixels from the slim sheet's top edge to the bottom of the screen, so the day map can stop above it. */
  sheetGap?: number | null;
}) {
  const [mode, setMode] = useState<"day" | "trip">("day");
  const s = props.schedules[props.dayId];
  const wi = props.whatIf;
  const sandbox = Boolean(props.sandbox && wi);
  const night = sandbox && wi && mode === "day" && isChoiceDay(props.dayId) ? props.dayId : null;
  // The day map is sized to fill the screen between this panel's top and the sheet. Opening the tab
  // lands there at once; turning the what-if on or picking another day glides back to it.
  const panel = useRef<HTMLElement | null>(null);
  const landed = useRef(false);
  useEffect(() => {
    if (!sandbox) {
      landed.current = false;
      return;
    }
    const behavior: ScrollBehavior = landed.current ? "smooth" : "auto";
    landed.current = true;
    const frame = requestAnimationFrame(() => panel.current?.scrollIntoView?.({ block: "start", behavior }));
    return () => cancelAnimationFrame(frame);
  }, [sandbox, props.dayId, mode]);
  const mapProps = {
    ...props,
    sandbox,
    onPickDay: (id: DayId) => {
      // In the what-if, a tap on a route opens its day on this map instead of leaving for Today.
      if (sandbox) setMode("day");
      props.onPickDay(id);
    },
  };
  return (
    <div className="screen">
      <section ref={panel} className={`panel trv ${sandbox ? "sandbox" : ""}`} aria-label={sandbox ? "What-if map" : "Traverse map"}>
        <div className="trv-head">
          <span className="label">
            {s.day.weekday.slice(0, 3)} {Number(s.day.date.slice(8))}
            <span className="wide-only"> · {SOL[props.dayId]}</span>
          </span>
          <div className="trv-tools">
            <div className="toggle" role="group" aria-label="Map view">
              <button className={mode === "day" ? "on" : ""} aria-pressed={mode === "day"} onClick={() => setMode("day")}>
                Day
              </button>
              <button className={mode === "trip" ? "on" : ""} aria-pressed={mode === "trip"} onClick={() => setMode("trip")}>
                Whole trip
              </button>
            </div>
            {wi && (
              <button className={`wi-switch ${wi.on ? "on" : ""}`} aria-pressed={wi.on} onClick={wi.onToggle}>
                <Icon name="split" size={15} />
                What if
                {wi.saved && !wi.on && <i className="dot" aria-label="saved" />}
              </button>
            )}
          </div>
        </div>
        {night && wi && (
          <div className="wi-night">
            <span className="label">
              {s.day.weekday} ends at
              {wi.driven.has(night) && <small>Driven</small>}
            </span>
            <div className="seg" role="group" aria-label={`Where ${s.day.weekday} ends`}>
              {lettersInShownOrder(night).map((letter) => (
                <button
                  key={letter}
                  className={wi.picks[night] === letter ? "on" : ""}
                  aria-pressed={wi.picks[night] === letter}
                  disabled={wi.driven.has(night)}
                  onClick={() => wi.onPick(night, letter)}
                >
                  <small>{shownLetter(night, letter)}</small>
                  {SHORT_PLACE[night][letter]}
                </button>
              ))}
            </div>
          </div>
        )}
        {mode === "day" ? <DayMap {...mapProps} night={night} /> : <TripMap {...mapProps} />}
      </section>
      {!sandbox && (mode === "day" ? <DaySummary schedule={s} /> : <TripSummary schedules={props.schedules} />)}
      <p className="note" style={{ padding: "0 4px" }}>
        {sandbox
          ? mode === "day"
            ? `Rose is the what-if, and gray dashes show your plan where it differs.${night && !wi?.driven.has(night) ? " Tap a dashed ring to end the night there." : ""}`
            : "Rose is the what-if and gray is your plan. Tap a route to open its day."
          : `Routes trace the planned stops, not road geometry. ${mode === "day" ? "Tap a stop to open it on Today." : "Tap a route to open its day."}`}
      </p>
      {!sandbox && <RoverRing />}
    </div>
  );
}

interface CardSpec {
  key: string;
  mile: number;
  point: LatLon;
  name: string;
  sub: string;
  icon: IconName | null;
  kind: "start" | "charge" | "opt" | "end";
}

interface MapProps {
  schedules: Record<DayId, DaySchedule>;
  planSchedules?: Record<DayId, DaySchedule>;
  dayId: DayId;
  activeDay: DayId;
  reading: TrackReading | null;
  gpsPoint: LatLon | null;
  route: "I95" | "BYPASS";
  onPickDay: (day: DayId) => void;
  sandbox: boolean;
  whatIf?: WhatIfLayer;
  sheetGap?: number | null;
}

/** Same route, point for point. */
function sameLine(a: LatLon[], b: LatLon[]): boolean {
  return a.length === b.length && a.every((p, i) => Math.abs(p.lat - b[i].lat) < 1e-6 && Math.abs(p.lon - b[i].lon) < 1e-6);
}

/**
 * In the what-if, the day map fills the room between its picker and the slim sheet, with the panel at
 * the top of the screen, so nothing sits under the sheet. The page measures where the map sits in its
 * panel; CSS turns that into a height, and the map's frame follows the height it gets.
 */
function useFitAboveSheet(on: boolean, gap: number | null | undefined, remeasure: unknown, cards: number) {
  const box = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<{ off: number; below: number } | null>(null);
  const [h, setH] = useState<number | null>(null);
  // Screen pixels per map unit, so the cards (a fixed size on screen) can be spaced in map units.
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const panel = el.closest(".trv");
    if (!on) {
      setSpot(null);
      setH(null);
    }
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 120) return;
      const k = r.width / W;
      setScale((v) => (Math.abs(v - k) < 0.005 ? v : k));
      if (!on || !panel) return;
      const p = panel.getBoundingClientRect();
      const off = Math.round(r.top - p.top);
      const below = Math.max(0, Math.round(p.bottom - r.bottom));
      setSpot((v) => (v && v.off === off && v.below === below ? v : { off, below }));
      const next = Math.round((W * r.height) / r.width);
      if (next > 0) setH((x) => (x === next ? x : next));
    };
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [on, remeasure]);
  // A short screen still gets a map tall enough to stack every card without overlap; the page scrolls for the rest.
  const minPx = Math.max(300, Math.ceil((cards - 1) * CARD_STEP + 72 * scale));
  const fit = on && spot
    ? { h, vars: { "--map-off": `${spot.off}px`, "--map-below": `${spot.below}px`, "--sheet-gap": `${gap ?? 230}px`, "--map-min": `${minPx}px` } }
    : null;
  return { box, fit, scale };
}

/** A break spot's name, short enough for its card: "Brevard rest area", or the place alone when that runs long. */
function breakName(name: string): string {
  const place = name.replace(/\s+(County\s+)?(rest area|welcome center|visitor center|service plaza|service area|travel plaza).*$/i, "").replace(/,.*$/, "");
  const full = `${place} rest area`;
  return full.length <= 18 ? full : place;
}

/** The stop cards for a day, before they're placed. Cards don't depend on the frame, so the frame can size itself to them. */
function dayCards(s: DaySchedule): CardSpec[] {
  const cards: CardSpec[] = [];
  s.stops.forEach((stop, index) => {
    const brk = s.breaks.find((b) => b.beforeStop === index)?.suggestion;
    if (brk && brk.spot.lat != null && brk.spot.lon != null) {
      cards.push({
        key: `${stop.id}-break`,
        mile: brk.mile,
        point: { lat: brk.spot.lat, lon: brk.spot.lon },
        name: breakName(brk.spot.name),
        sub: `${formatClock(brk.atAbs)} · optional`,
        icon: "baby",
        kind: "opt",
      });
    }
    // A stop the truck's own planner picks has no site yet, so it sits on the line at its mile.
    const point = stop.point ?? (stop.kind === "charge" ? pointAtMile(s, stop.mile) : null);
    if (!point) return;
    const first = s.stops[0];
    if (stop.kind === "depart") {
      const roll = first.minutes > 0 ? ` · roll ${clockParts(first.departAbs).t}` : "";
      cards.push({ key: stop.id, mile: 0, point, name: townOf(stop.name), sub: `${formatClock(s.day.departAbs)}${roll}`, icon: null, kind: "start" });
    } else if (stop.kind === "arrive") {
      const node = shortStop(stop) === "Hotel" ? townOf(stop.name) : shortStop(stop);
      cards.push({ key: stop.id, mile: stop.mile, point, name: node, sub: `${formatClock(stop.arriveAbs)} · mile ${Math.round(stop.mile)}`, icon: stop.nodeId === "ORIGIN" ? "home" : "bed", kind: "end" });
    } else {
      // LIVE rides in the name, so the time and minutes fit on a phone-width card.
      const name = stop.point ? shortStop(stop) : "Truck's charger";
      cards.push({
        key: stop.id,
        mile: stop.mile,
        point,
        name: stop.kind === "work" ? `${name} · LIVE` : name,
        sub: `${formatClock(stop.arriveAbs)} · ${Math.round(stop.minutes)} min`,
        icon: stop.kind === "work" ? "live" : "bolt",
        kind: "charge",
      });
    }
  });
  return cards;
}

function DayMap(props: MapProps & { night: ChoiceDayId | null }) {
  const s = props.schedules[props.dayId];
  const cards = dayCards(s);
  const { box, fit, scale } = useFitAboveSheet(props.sandbox, props.sheetGap, props.night, cards.length);
  const H = fit?.h ?? DAY_H;
  // The plan's line shows only where the what-if leaves it; drawn under an identical route it reads as a second road.
  const planDay = props.sandbox ? props.planSchedules?.[props.dayId] ?? null : null;
  const plan = planDay && !sameLine(planDay.line, s.line) ? planDay : null;
  // The other places this night could end, as rings to tap.
  const night = props.night;
  const rings = night && props.whatIf
    ? LETTERS.filter((letter) => letter !== props.whatIf!.picks[night]).map((letter) => ({ letter, point: nodePoint(choiceNode(night, letter, "ROVER")) }))
    : [];
  const lats = [...s.line.map((p) => p.lat), ...rings.map((r) => r.point.lat), ...(plan ? plan.line.map((p) => p.lat) : [])];
  const lons = [...s.line.map((p) => p.lon), ...rings.map((r) => r.point.lon), ...(plan ? plan.line.map((p) => p.lon) : [])];
  const pad = 0.12;
  const bounds = {
    minLat: Math.min(...lats) - pad,
    maxLat: Math.max(...lats) + pad,
    minLon: Math.min(...lons) - pad,
    maxLon: Math.max(...lons) + pad,
  };
  // The day's line sits in the left half; the stop cards take the right.
  // The inset leaves room for the truck marker's pill on both sides of the line.
  const xy = projector(bounds, { x: 44, y: 36, w: W * 0.46 - 50, h: H - 72 });
  const cardX = W * 0.51;
  const inDay = (p: LatLon) => p.lat >= bounds.minLat && p.lat <= bounds.maxLat && p.lon >= bounds.minLon && p.lon <= bounds.maxLon;
  // The what-if is a plan, not the drive, so the truck's live spot stays on the plan's map.
  const rover = !props.sandbox && props.gpsPoint && inDay(props.gpsPoint) ? roverBox(xy(props.gpsPoint)) : null;

  // Each card sits level with its stop, nudged apart so none overlap. Cards keep 62 units apart, closing
  // up when a shorter frame has to hold them all, but never closer than a card's own height on screen.
  const floor = CARD_STEP / scale;
  const GAP = cards.length > 1 ? Math.max(floor, Math.min(Math.max(62, floor), (H - 68) / (cards.length - 1))) : 62;
  const placed = cards.map((c) => ({ ...c, y: xy(c.point)[1] })).sort((a, b) => a.y - b.y);
  const ys = placed.map((c) => Math.max(34, Math.min(H - 34, c.y)));
  for (let i = 1; i < ys.length; i += 1) ys[i] = Math.max(ys[i], ys[i - 1] + GAP);
  const over = ys.length > 0 ? ys[ys.length - 1] - (H - 34) : 0;
  if (over > 0) {
    ys[ys.length - 1] -= over;
    for (let i = ys.length - 2; i >= 0; i -= 1) ys[i] = Math.min(ys[i], ys[i + 1] - GAP);
  }
  // A card never sits over the truck: one that would steps above or below it, and the rest follow.
  if (rover && rover.x1 > cardX) {
    const HALF = 26;
    const clash = (y: number) => y + HALF > rover.y0 && y - HALF < rover.y1;
    for (let i = 0; i < ys.length; i += 1) {
      if (!clash(ys[i])) continue;
      const below = rover.y1 + HALF + 2;
      const above = rover.y0 - HALF - 2;
      const roomBelow = below + (ys.length - 1 - i) * GAP <= H - 20;
      if (roomBelow) {
        ys[i] = below;
        for (let j = i + 1; j < ys.length; j += 1) ys[j] = Math.max(ys[j], ys[j - 1] + GAP);
      } else {
        ys[i] = above;
        for (let j = i - 1; j >= 0; j -= 1) ys[j] = Math.min(ys[j], ys[j + 1] - GAP);
      }
    }
  }

  // The ocean label sits in the widest gap between cards, and drops out when no gap is wide enough.
  let oceanY: number | null = null;
  let oceanRoom = 0;
  for (let y = H * 0.12; y <= H * 0.9; y += 4) {
    const room = ys.reduce((m, cy) => Math.min(m, Math.abs(cy - y)), Infinity);
    if (room > oceanRoom) {
      oceanRoom = room;
      oceanY = y;
    }
  }
  if (oceanRoom < 44) oceanY = null;

  // A ring keeps clear of the stops and of the other ring. One that would land on a stop (Daytona is both
  // a charge stop and a place to sleep) or crowd its neighbor steps aside, with a short tie back to its spot.
  // Two stops a few miles apart (Ridgeland's charger and the Pooler hotel) would draw one circle over
  // the other, so each pair that touches eases apart along the line between them until both read.
  const stopSpots = placed.map((c) => {
    const [x, y] = xy(c.point);
    return { x, y, r: c.kind === "charge" ? 14 : c.kind === "start" ? 9 : 13 };
  });
  for (let pass = 0; pass < 4; pass += 1)
    for (let i = 0; i < stopSpots.length; i += 1)
      for (let j = i + 1; j < stopSpots.length; j += 1) {
        const a = stopSpots[i];
        const b = stopSpots[j];
        const need = a.r + b.r + 3;
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d >= need) continue;
        const ux = d > 0.5 ? (b.x - a.x) / d : 0;
        const uy = d > 0.5 ? (b.y - a.y) / d : 1;
        const push = (need - d) / 2;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
      }
  for (const c of stopSpots) {
    c.x = Math.max(c.r + 2, Math.min(cardX - c.r - 4, c.x));
    c.y = Math.max(c.r + 2, Math.min(H - c.r - 2, c.y));
  }
  const ringGap = RING_STEP / scale;
  const SIDE: [number, number][] = [[0, 0], [-30, 0], [30, 0], [-44, 0], [44, 0], [-30, -24], [-30, 24], [30, -24], [30, 24], [-58, 0], [58, 0]];
  const ringSpots: { letter: Letter; point: LatLon; px: number; py: number; x: number; y: number; onStop: boolean }[] = [];
  for (const r of rings) {
    const [px, py] = xy(r.point);
    const onStop = stopSpots.some((c) => Math.hypot(c.x - px, c.y - py) < c.r + 14);
    let best = { x: Math.max(14, px - 30), y: py, room: -Infinity };
    for (const [dx, dy] of SIDE) {
      const x = px + dx;
      const y = py + dy;
      if (x < 14 || x > cardX - 16 || y < 14 || y > H - 14) continue;
      const room = Math.min(
        ...stopSpots.map((c) => Math.hypot(c.x - x, c.y - y) - (c.r + 15)),
        ...ringSpots.map((o) => Math.hypot(o.x - x, o.y - y) - ringGap),
        Infinity,
      );
      if (room >= 0) {
        best = { x, y, room };
        break;
      }
      if (room > best.room) best = { x, y, room };
    }
    ringSpots.push({ ...r, px, py, x: best.x, y: best.y, onStop });
  }
  const tracking = props.activeDay === props.dayId && props.reading?.onRoute ? props.reading : null;
  // The other days' routes give the plan its context; in the what-if they read as more plans, so they drop out.
  const others = props.sandbox ? [] : DAY_ORDER.filter((id) => id !== props.dayId);
  const nodes: ReactNode[] = placed.map((c, i) => {
    const [tx, ty] = xy(c.point);
    const { x, y } = stopSpots[i];
    const color = c.kind === "charge" ? "var(--charge)" : c.kind === "opt" ? "var(--text-2)" : "var(--text-1)";
    const r = c.kind === "charge" ? 14 : c.kind === "start" ? 9 : 13;
    return (
      <g key={c.key}>
        <line
          x1={x + r}
          y1={y}
          x2={cardX}
          y2={ys[i]}
          stroke={c.kind === "charge" ? "var(--charge)" : "var(--line-hi)"}
          strokeWidth={1.2}
          strokeDasharray={c.kind === "opt" ? "3 3" : undefined}
        />
        {/* A stop eased off its spot keeps a dot on the route where it really is. */}
        {Math.hypot(x - tx, y - ty) > r && <circle className="stop-spot" cx={tx} cy={ty} r={2.5} fill={color} />}
        <circle cx={x} cy={y} r={r} fill="var(--bg-0)" stroke={color} strokeWidth={2} strokeDasharray={c.kind === "opt" ? "3 2.5" : undefined} />
        {c.kind === "start" && <circle cx={x} cy={y} r={4} fill="var(--text-1)" />}
        {c.icon && (
          <g transform={`translate(${x - 8} ${y - 8})`} style={{ color }}>
            <Icon name={c.icon} size={16} />
          </g>
        )}
      </g>
    );
  });

  return (
    <div ref={box} className={`map ${fit ? "fit" : ""}`} style={fit ? (fit.vars as CSSProperties) : { aspectRatio: `${W} / ${H}` }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${SOL[props.dayId]} ${props.sandbox ? "what-if " : ""}route with its stops`}>
        <Land xy={xy} />
        {oceanY != null && (
          <text x={W * 0.75} y={oceanY + 4} fontSize={11} fill="var(--text-3)" fillOpacity={0.6} fontFamily="var(--font-mono)" letterSpacing="0.3em" textAnchor="middle">
            ATLANTIC
          </text>
        )}
        {others.map((id) => (
          <path
            key={id}
            d={pathOf(props.schedules[id].line, xy)}
            fill="none"
            stroke="var(--text-3)"
            strokeOpacity={0.45}
            strokeWidth={1.5}
            strokeDasharray="4 4"
            transform={NORTH.includes(id) ? undefined : `translate(${RETURN_SHIFT},0)`}
          />
        ))}
        {plan && <path d={pathOf(plan.line, xy)} fill="none" stroke="var(--text-2)" strokeOpacity={0.7} strokeWidth={2} strokeDasharray="5 5" strokeLinecap="round" />}
        <path
          d={pathOf(s.line, xy)}
          fill="none"
          stroke={props.sandbox ? "var(--whatif)" : "var(--text-1)"}
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {tracking && <Driven xy={xy} schedule={s} reading={tracking} />}
        <Bridge xy={xy} route={props.route} avoid={[...stopSpots, ...ringSpots.map((r) => ({ x: r.x, y: r.y, r: 12 }))]} maxX={cardX - 4} />
        {nodes}
        {ringSpots.map((r) => {
          const moved = Math.hypot(r.x - r.px, r.y - r.py) > 0.5;
          const d = Math.hypot(r.x - r.px, r.y - r.py) || 1;
          const ux = (r.px - r.x) / d;
          const uy = (r.py - r.y) / d;
          // The tie stops at the stop's edge when the spot is a stop, and at a small dot when it isn't.
          const end = r.onStop ? 15 : 3;
          return (
            <g key={r.letter} className="wi-ring">
              {moved && d > 12 + end && (
                <line x1={r.x + ux * 12} y1={r.y + uy * 12} x2={r.px - ux * end} y2={r.py - uy * end} stroke="var(--whatif)" strokeWidth={1.5} strokeDasharray="2 2" />
              )}
              {moved && !r.onStop && <circle className="wi-ring-spot" cx={r.px} cy={r.py} r={2.5} fill="var(--whatif)" />}
              <circle cx={r.x} cy={r.y} r={12} fill="var(--bg-0)" stroke="var(--whatif)" strokeWidth={2} strokeDasharray="4 3" />
              <text x={r.x} y={r.y + 4.5} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--whatif)">
                {night ? shownLetter(night, r.letter) : r.letter}
              </text>
            </g>
          );
        })}
        {rover && props.gpsPoint && <Rover xy={xy} point={props.gpsPoint} />}
      </svg>
      {placed.map((c, i) => (
        <button
          key={c.key}
          className={`map-card ${c.kind === "charge" ? "charge" : c.kind === "opt" ? "opt" : ""}`}
          style={{ top: `${(ys[i] / H) * 100}%` }}
          onClick={() => (props.sandbox && props.whatIf ? props.whatIf.onOpenDay() : props.onPickDay(props.dayId))}
          aria-label={`${c.name}, ${c.sub}. ${props.sandbox ? "Show this day." : "Open on Today."}`}
        >
          <span className="n">{c.name}</span>
          <span className="s">{c.sub}</span>
          <Icon name="chev" size={16} />
        </button>
      ))}
      {night &&
        props.whatIf &&
        !props.whatIf.driven.has(night) &&
        ringSpots.map((r) => {
          return (
            <button
              key={r.letter}
              className="map-ring"
              style={{ left: `${(r.x / W) * 100}%`, top: `${(r.y / H) * 100}%` }}
              onClick={() => props.whatIf!.onPick(night, r.letter)}
              aria-label={`End ${s.day.weekday} at ${SHORT_PLACE[night][r.letter]}`}
              title={SHORT_PLACE[night][r.letter]}
            />
          );
        })}
    </div>
  );
}

function TripMap(props: MapProps) {
  const { schedules } = props;
  const H = TRIP_H;
  const plan = props.sandbox ? props.planSchedules ?? null : null;
  const xy = projector(WHOLE, { x: 20, y: 20, w: W - 40, h: H - 40 });
  const activeIndex = DAY_ORDER.indexOf(props.activeDay);
  const tracking = props.reading?.onRoute ? props.reading : null;
  // As on the day map, the what-if is a plan, so the truck's live spot stays on the plan's map.
  const gps = props.sandbox ? null : props.gpsPoint;
  const rover = gps ? roverBox(xy(gps)) : null;
  return (
    <div className="map" style={{ aspectRatio: `${W} / ${H}` }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Route from home to Bethany and back, with overnight stops">
        <Land xy={xy} />
        {plan &&
          DAY_ORDER.map((id) => (
            <path
              key={`plan-${id}`}
              d={pathOf(plan[id].line, xy)}
              fill="none"
              stroke="var(--text-2)"
              strokeOpacity={0.6}
              strokeWidth={1.6}
              strokeDasharray="4 4"
              transform={NORTH.includes(id) ? undefined : `translate(${RETURN_SHIFT},0)`}
            />
          ))}
        {DAY_ORDER.map((id) => {
          const s = schedules[id];
          const north = NORTH.includes(id);
          const done = DAY_ORDER.indexOf(id) < activeIndex;
          const picked = id === props.dayId;
          const shift = north ? 0 : RETURN_SHIFT;
          return (
            <g key={id} onClick={() => props.onPickDay(id)} className="trv-day">
              {/* Wide invisible stroke so the route is easy to tap. */}
              <path d={pathOf(s.line, xy)} fill="none" stroke="transparent" strokeWidth={18} transform={`translate(${shift},0)`} />
              <path
                d={pathOf(s.line, xy)}
                fill="none"
                stroke={props.sandbox ? "var(--whatif)" : picked || done ? "var(--text-1)" : north ? "var(--text-2)" : "var(--text-3)"}
                strokeOpacity={picked || done ? 1 : north ? 0.9 : 0.7}
                strokeWidth={picked ? 3.4 : done ? 3 : north ? 2.2 : 1.8}
                strokeDasharray={picked || done || north ? undefined : "5 5"}
                strokeLinecap="round"
                strokeLinejoin="round"
                transform={`translate(${shift},0)`}
              />
              {s.stops
                .filter((stop) => stop.kind === "charge" || (stop.kind === "work" && stop.point))
                .map((stop) => {
                  const [x, y] = xy(stop.point ?? pointAtMile(s, stop.mile));
                  return <circle key={stop.id} cx={x + shift} cy={y} r={3} fill="var(--charge)" stroke="var(--bg-0)" strokeWidth={1.2} />;
                })}
            </g>
          );
        })}
        {tracking && <Driven xy={xy} schedule={schedules[props.activeDay]} reading={tracking} />}
        <Bridge xy={xy} route={props.route} />
        {NORTH.map((id) => {
          const s = schedules[id];
          const first = s.stops[0];
          const last = s.stops[s.stops.length - 1];
          const ends = id === "WED" ? [first, last] : [last];
          return ends.map((stop) => {
            const [x, y] = xy(stop.point!);
            let left = x > W - 130;
            let tx = left ? x - 14 : x + 14;
            const ty = id === "FRI" ? y - 18 : y;
            const startOfTrip = id === "WED" && stop === first;
            const sub = startOfTrip ? `${SOL.WED} · ${formatClock(s.day.departAbs)}` : `${SOL[id]} · ${formatClock(stop.arriveAbs)}`;
            // Keep the label clear of the riding truck: if they'd touch, the label steps past the marker.
            if (rover) {
              const width = Math.max(townOf(stop.name).length * 7.4, sub.length * 6.8);
              const x0 = left ? tx - width : tx;
              const hit = x0 < rover.x1 && x0 + width > rover.x0 && ty - 12 < rover.y1 && ty + 19 > rover.y0;
              if (hit) {
                left = rover.x1 + 8 + width > W;
                tx = left ? rover.x0 - 8 : rover.x1 + 8;
              }
            }
            const anchor = left ? "end" : "start";
            return (
              <g key={`${id}-${stop.id}`}>
                <circle cx={x} cy={y} r={startOfTrip || id === "FRI" ? 7 : 5} fill="var(--bg-0)" stroke="var(--text-1)" strokeWidth={2} />
                <text x={tx} y={ty + 1} fontSize={12} fontWeight={600} fill="var(--text-1)" textAnchor={anchor} paintOrder="stroke" stroke="var(--bg-0)" strokeWidth={3}>
                  {townOf(stop.name)}
                </text>
                <text x={tx} y={ty + 15} fontSize={11} fill="var(--text-2)" fontFamily="var(--font-mono)" textAnchor={anchor} paintOrder="stroke" stroke="var(--bg-0)" strokeWidth={3}>
                  {sub}
                </text>
              </g>
            );
          });
        })}
        {gps && <Rover xy={xy} point={gps} />}
      </svg>
    </div>
  );
}

function BigClock({ abs, label }: { abs: number; label: string }) {
  const c = clockParts(abs);
  return (
    <div className="big-num">
      <span className="v">
        {c.t}
        <small>{c.ap}</small>
      </span>
      <span className="label">{label}</span>
    </div>
  );
}

function DaySummary({ schedule }: { schedule: DaySchedule }) {
  const last = schedule.stops[schedule.stops.length - 1];
  return (
    <section className="panel summary" aria-label="Day summary">
      <div className="title">
        <span>
          {townOf(schedule.day.fromName)} to {townOf(schedule.day.toName)}
        </span>
        <StatusPill tone={scheduleTone(schedule)} />
      </div>
      <div className="nums">
        <BigClock abs={schedule.day.departAbs} label="LEAVE" />
        <BigClock abs={last.arriveAbs} label="ARRIVE" />
        <div className="big-num">
          <span className="v">
            {formatHours(schedule.day.driveHours.likely)}
            <small>h</small>
          </span>
          <span className="label">DRIVE</span>
        </div>
        <div className="big-num">
          <span className="v">
            {Math.round(schedule.totalMiles)}
            <small>mi</small>
          </span>
          <span className="label">MILES</span>
        </div>
      </div>
    </section>
  );
}

function TripSummary({ schedules }: { schedules: Record<DayId, DaySchedule> }) {
  const back = DAY_ORDER.filter((id) => !NORTH.includes(id));
  const sum = (ids: DayId[], f: (s: DaySchedule) => number) => ids.reduce((acc, id) => acc + f(schedules[id]), 0);
  const charges = (s: DaySchedule) => s.stops.filter((stop) => stop.kind === "charge" || stop.kind === "work").length;
  const hours = (ids: DayId[]) => formatHoursUnit(sum(ids, (s) => s.day.driveMinutes.likely) / 60);
  return (
    <section className="panel summary" aria-label="Trip totals">
      <div className="title">
        <span>Home to Bethany and back</span>
      </div>
      <div className="nums three">
        <div className="big-num">
          <span className="v">
            {Math.round(sum(NORTH, (s) => s.totalMiles)).toLocaleString()}
            <small>mi</small>
          </span>
          <span className="label">NORTH · {hours(NORTH)}</span>
        </div>
        <div className="big-num">
          <span className="v">
            {Math.round(sum(back, (s) => s.totalMiles)).toLocaleString()}
            <small>mi</small>
          </span>
          <span className="label">RETURN · {hours(back)}</span>
        </div>
        <div className="big-num">
          <span className="v">{sum(DAY_ORDER, charges)}</span>
          <span className="label">CHARGE STOPS</span>
        </div>
      </div>
    </section>
  );
}
