import { useId } from "react";
import type { ReactNode } from "react";
import type { DayId } from "../engine";
import { MARK_LARGE, MARK_MEDIUM, MARK_SMALL, ROVER_RING_LARGE, ROVER_RING_SMALL, WORDMARK } from "./logoPaths";

export type Tone = "ok" | "warn" | "fail";

export const SOL: Record<DayId, string> = {
  WED: "SOL 01",
  THU: "SOL 02",
  FRI: "SOL 03",
  MON: "SOL 04",
  TUE: "SOL 05",
  WEDR: "SOL 06",
};

export const TONE_WORD: Record<Tone, string> = { ok: "ON TRACK", warn: "WATCH", fail: "LATE" };

/** Status never relies on color alone: circle, triangle, square. */
export function Glyph({ tone, size = 12 }: { tone: Tone; size?: number }) {
  const cls = `glyph st-${tone}`;
  if (tone === "ok") {
    return (
      <svg className={cls} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
        <circle cx="6" cy="6" r="5" fill="currentColor" />
      </svg>
    );
  }
  if (tone === "warn") {
    return (
      <svg className={cls} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
        <path d="M6 1 L11.2 10.6 H0.8 Z" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className={cls} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
      <rect x="1.2" y="1.2" width="9.6" height="9.6" fill="currentColor" />
    </svg>
  );
}

/** The Rover mark: a flat Cybertruck wedge on notched rover wheels, wrapped in a Saturn ring.
 *  Paths come from design/logo.py. Fills come from CSS variables, so night mode recolours it.
 *  Small master (topbar, favicon) has solid wheels and one cyan ring; large adds the rose and E-ring bands. */
/** The ring's centre line for each master, fitted to its bands, so a light can travel around it. */
const ORBIT: Record<"small" | "medium" | "large", { cx: number; cy: number; rx: number; ry: number; rot: number }> = {
  small: { cx: 80.09, cy: 78.81, rx: 83.14, ry: 13.94, rot: -9.29 },
  medium: { cx: 80.09, cy: 78.81, rx: 83.14, ry: 13.94, rot: -9.29 },
  large: { cx: 80.06, cy: 78.76, rx: 84.49, ry: 13.71, rot: -9.16 },
};

/** A light that runs around the ring: behind the truck on the far side, over it on the near side. */
type Orbit = { cx: number; cy: number; rx: number; ry: number; rot: number };
function OrbitLight({ o, laps, front, clip }: { o: Orbit; laps: number | "infinite"; front?: boolean; clip?: string }) {
  const d = `M${o.cx - o.rx} ${o.cy}a${o.rx} ${o.ry} 0 1 0 ${2 * o.rx} 0a${o.rx} ${o.ry} 0 1 0 ${-2 * o.rx} 0`;
  const style = { animationIterationCount: laps === "infinite" ? "infinite" : String(laps) };
  return (
    <g clipPath={front ? `url(#${clip})` : undefined}>
      <g transform={`rotate(${o.rot} ${o.cx} ${o.cy})`}>
        <path className="orbit-tail" d={d} pathLength={100} style={style} />
        <path className="orbit-head" d={d} pathLength={100} style={style} />
      </g>
    </g>
  );
}

export function Patch({
  master = "small",
  className = "patch",
  orbit,
  place,
}: {
  master?: "small" | "medium" | "large";
  className?: string;
  /** Position and size when the mark sits inside another SVG, like the map. */
  place?: { x: number; y: number; width: number };
  /** Laps of the ring light; leave it out for a still mark. */
  orbit?: number | "infinite";
}) {
  const id = useId().replace(/:/g, "");
  const m = master === "large" ? MARK_LARGE : master === "medium" ? MARK_MEDIUM : MARK_SMALL;
  const o = ORBIT[master];
  const [x, y, w, h] = m.box;
  const firstBody = m.layers.findIndex((l) => l.role === "body");
  const layer = (l: (typeof m.layers)[number], i: number) => <path key={i} className={`lg-${l.tone}`} d={l.d} mask={l.holes ? `url(#lm${id}${i})` : undefined} />;
  return (
    <svg
      className={`logo ${className}`}
      viewBox={`${x} ${y} ${w} ${h}`}
      overflow="visible"
      aria-hidden="true"
      {...(place ? { x: place.x, y: place.y, width: place.width, height: (place.width * h) / w } : {})}
    >
      <defs>
        {m.layers.map((l, i) =>
          l.holes ? (
            <mask key={i} id={`lm${id}${i}`} maskUnits="userSpaceOnUse" x={x - 4} y={y - 4} width={w + 8} height={h + 8}>
              <rect x={x - 4} y={y - 4} width={w + 8} height={h + 8} fill="#fff" />
              <path d={l.holes} fill="#000" />
            </mask>
          ) : null,
        )}
        {orbit != null && (
          <clipPath id={`oc${id}`}>
            <rect x={o.cx - o.rx - 10} y={o.cy} width={2 * o.rx + 20} height={40} transform={`rotate(${o.rot} ${o.cx} ${o.cy})`} />
          </clipPath>
        )}
      </defs>
      {m.layers.slice(0, firstBody).map((l, i) => layer(l, i))}
      {orbit != null && <OrbitLight o={o} laps={orbit} />}
      {layer(m.layers[firstBody], firstBody)}
      {orbit != null && <OrbitLight o={o} laps={orbit} front clip={`oc${id}`} />}
      {m.layers.slice(firstBody + 1).map((l, i) => layer(l, firstBody + 1 + i))}
    </svg>
  );
}

/** ROVER in straight-stroke letters, drawn as outlines so it matches the mark at any size. */
export function Wordmark({ className = "wordmark-svg" }: { className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${WORDMARK.width} ${WORDMARK.height}`} aria-hidden="true">
      <path d={WORDMARK.d} />
    </svg>
  );
}

/** Secondary logo: ROVER with the primary's ring around the V. Large keeps all four bands; small keeps one cyan band.
 *  The ring's back half hides behind the letters and its front half cuts across them, each with a small clearance. */
export function RoverRing({ master = "large", className = "rover-ring" }: { master?: "large" | "small"; className?: string }) {
  const id = useId().replace(/:/g, "");
  const m = master === "large" ? ROVER_RING_LARGE : ROVER_RING_SMALL;
  const [x, y, w, h] = m.box;
  const area = { maskUnits: "userSpaceOnUse" as const, x: x - 2, y: y - 2, width: w + 4, height: h + 4 };
  return (
    <svg className={`logo ${className}`} viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label="Rover">
      <defs>
        <mask id={`rb${id}`} {...area}>
          <rect x={x - 2} y={y - 2} width={w + 4} height={h + 4} fill="#fff" />
          <path d={WORDMARK.d} fill="#000" stroke="#000" strokeWidth={2 * m.gap} strokeLinejoin="round" />
        </mask>
        <mask id={`rw${id}`} {...area}>
          <rect x={x - 2} y={y - 2} width={w + 4} height={h + 4} fill="#fff" />
          <path d={m.front.map((b) => b.d).join(" ")} fill="#000" stroke="#000" strokeWidth={2 * m.gap} strokeLinejoin="round" />
        </mask>
      </defs>
      <g mask={`url(#rb${id})`}>
        {m.back.map((b, i) => (
          <path key={i} className={`lg-${b.tone}`} d={b.d} />
        ))}
      </g>
      <path className="rr-word" d={WORDMARK.d} mask={`url(#rw${id})`} />
      {m.front.map((b, i) => (
        <path key={i} className={`lg-${b.tone}`} d={b.d} />
      ))}
    </svg>
  );
}

export function TabIcon({ name }: { name: "today" | "traverse" | "options" | "log" }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (name) {
    case "today":
      return <Icon name="clock" size={22} />;
    case "traverse":
      return (
        <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true">
          <path d="M3 20 C9 16 11 8 21 4" {...common} strokeDasharray="2 3.2" />
          <circle cx="3" cy="20" r="2" fill="currentColor" />
          <circle cx="21" cy="4" r="2" fill="currentColor" />
        </svg>
      );
    case "options":
      // A fork in the road: three ways forward.
      return (
        <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true">
          <path d="M12 22 V10 M12 10 L5 2 M12 10 L19 2 M12 10 V1" {...common} />
        </svg>
      );
    case "log":
      return <Icon name="list" size={22} />;
  }
}

/** Icon paths on a 24 grid, from the approved mockup kit (design/src/lib.py). Stroke follows the text color. */
const STROKE: Record<string, string> = {
  food: "M7 3v7M4.5 3v5.5a2.5 2.5 0 0 0 5 0V3M7 10.5V21M17.5 21V3c-2.2 1.6-3.5 4.2-3.5 7.5V14h3.5",
  cup: "M5 9h11v4.5a5.5 5.5 0 0 1-5.5 5.5h0A5.5 5.5 0 0 1 5 13.5zM16 10.5h1.2a2.6 2.6 0 0 1 0 5.2H16M8.5 3.2c-.9 1 .9 2 0 3.1M12.5 3.2c-.9 1 .9 2 0 3.1",
  bed: "M3 19V6M3 15h18v4M21 15v-2.5A3.5 3.5 0 0 0 17.5 9H11v6",
  home: "M3.5 11L12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5.5h4V20",
  baby: "M12 20a7 7 0 1 0 0-14a7 7 0 0 0 0 14zM12 6c-.3-1.8 1.2-2.8 2.6-2M10 16.2c1.2.9 2.8.9 4 0",
  cat: "M4.5 4L8.6 7.6h6.8L19.5 4v8.5c0 4.4-3.4 7.5-7.5 7.5S4.5 16.9 4.5 12.5z",
  ball: "M12 20a8 8 0 1 0 0-16a8 8 0 0 0 0 16zM6.4 6.3c2.9 3 2.9 8.4 0 11.4M17.6 6.3c-2.9 3-2.9 8.4 0 11.4",
  pin: "M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 12.3a2.3 2.3 0 1 0 0-4.6a2.3 2.3 0 0 0 0 4.6z",
  send: "M20.5 3.5L10.5 13.5M20.5 3.5l-6 17-4-7-7-4z",
  phone: "M6.5 3.5h2.8l1.5 4.3-2.1 1.4a11.5 11.5 0 0 0 6.1 6.1l1.4-2.1 4.3 1.5v2.8a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z",
  clock: "M12 20.5a8.5 8.5 0 1 0 0-17a8.5 8.5 0 0 0 0 17zM12 7.5V12l3 2",
  warn: "M12 4L21.5 20H2.5zM12 10v4.5",
  split: "M12 21v-7.5M12 13.5L6.5 7M12 13.5L17.5 7M6 6.5v4M6 6.5h4M18 6.5v4M18 6.5h-4",
  moon: "M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z",
  sliders: "M4 7h16M4 17h16",
  cloud: "M7.5 18.5h9.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.2A3.4 3.4 0 0 0 7.5 18.5z",
  jacket: "M8.5 3.5L12 6l3.5-2.5L20 6l1 8h-3v7H6v-7H3l1-8zM12 6v15",
  chev: "M9.5 6l6 6-6 6",
  chevd: "M6 9.5l6 6 6-6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  loc: "M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM12 19.5a7.5 7.5 0 1 0 0-15a7.5 7.5 0 0 0 0 15zM12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22",
  share: "M12 3v12M7.5 7.5L12 3l4.5 4.5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6",
  wheel: "M8.2 4.5h7.6c4.9 0 6.2 1.5 6.2 7.5s-1.3 7.5-6.2 7.5H8.2C3.3 19.5 2 18 2 12s1.3-7.5 6.2-7.5zM2.6 12.6h6.6M14.8 12.6h6.6",
  truck: "M2.5 16.5v-3.2L10.5 9l11 2.4v5.1M5.3 16.5h-2.8M21.5 16.5h-2.2M14.6 16.5H9.4M7.4 18.6a2.1 2.1 0 1 0 0-4.2a2.1 2.1 0 0 0 0 4.2zM16.9 18.6a2.1 2.1 0 1 0 0-4.2a2.1 2.1 0 0 0 0 4.2z",
  lock: "M7.5 10.5V8a4.5 4.5 0 0 1 9 0v2.5M5.5 10.5h13v10h-13zM12 14.5v2.5",
  plus: "M12 5v14M5 12h14",
  live: "M12 14.2a2.2 2.2 0 1 0 0-4.4a2.2 2.2 0 0 0 0 4.4zM8.1 8.1a5.5 5.5 0 0 0 0 7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4",
  undo: "M9 14L4.5 9.5 9 5M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3",
  bottle: "M9.5 2.5h5M10.5 2.5v3L8.5 8v11.5a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2V8l-2-2.5v-3M8.5 12h7",
  diaper: "M3.5 7h17v3.5c0 4.7-3.8 8.5-8.5 8.5s-8.5-3.8-8.5-8.5zM3.5 10.5c3 0 5 1.8 5.5 4.5M20.5 10.5c-3 0-5 1.8-5.5 4.5",
  list: "M4 6.5l1.6 1.6 3-3M11.5 6.5H20M4 12.5l1.6 1.6 3-3M11.5 12.5H20M4.5 18.5h3.5M11.5 18.5H20",
  thermo: "M10 4.5a2 2 0 0 1 4 0v9.3a4 4 0 1 1-4 0zM12 9.5v6",
  plug: "M8 3v5M16 3v5M5.5 8h13v3a6.5 6.5 0 0 1-13 0zM12 17.5V21",
  people: "M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM3 20c0-3.6 2.7-6 6-6s6 2.4 6 6M16 4.8a3.2 3.2 0 0 1 0 6.1M18 14.3c1.8.8 3 2.8 3 5.7",
  info: "M12 20.5a8.5 8.5 0 1 0 0-17a8.5 8.5 0 0 0 0 17zM12 11v5.5",
  x: "M6 6l12 12M18 6L6 18",
  map: "M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5zM9 4v13.5M15 6.5V20",
  gear: "M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1",
};

export type IconName = keyof typeof STROKE | "bolt" | "paw";

/** One icon from the kit. `wheel` is the Cybertruck's squircle yoke: Drive uses it everywhere. */
export function Icon({ name, size = 20, label, className }: { name: IconName; size?: number; label?: string; className?: string }) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };
  const cls = `icon ic-${name}${className ? ` ${className}` : ""}`;
  if (name === "bolt") {
    return (
      <svg className={cls} viewBox="0 0 24 24" width={size} height={size} {...a11y}>
        <path d="M13.5 2.5L4.5 14H11l-1 7.5L19.5 10H13z" fill="currentColor" stroke="currentColor" strokeWidth={1} strokeLinejoin="round" />
      </svg>
    );
  }
  if (name === "paw") {
    return (
      <svg className={cls} viewBox="0 0 24 24" width={size} height={size} {...a11y}>
        <g fill="currentColor">
          <ellipse cx="12" cy="16" rx="4.4" ry="3.6" />
          <ellipse cx="5.8" cy="10.8" rx="1.9" ry="2.3" />
          <ellipse cx="9.4" cy="6.6" rx="1.9" ry="2.4" />
          <ellipse cx="14.6" cy="6.6" rx="1.9" ry="2.4" />
          <ellipse cx="18.2" cy="10.8" rx="1.9" ry="2.3" />
        </g>
      </svg>
    );
  }
  const sw = (1.75 * 24) / size;
  let extra: ReactNode = null;
  if (name === "baby") extra = (<><circle cx="9.4" cy="12.6" r="1" fill="currentColor" /><circle cx="14.6" cy="12.6" r="1" fill="currentColor" /></>);
  if (name === "cat")
    extra = (
      <>
        <circle cx="9.4" cy="12.4" r="1" fill="currentColor" />
        <circle cx="14.6" cy="12.4" r="1" fill="currentColor" />
        <path d="M11 15.2h2l-1 1.1z" fill="currentColor" stroke="currentColor" strokeWidth={0.6} strokeLinejoin="round" />
      </>
    );
  if (name === "warn") extra = <circle cx="12" cy="17.4" r="1.1" fill="currentColor" />;
  if (name === "info") extra = <circle cx="12" cy="7.8" r="1.1" fill="currentColor" />;
  if (name === "sliders")
    extra = (
      <>
        <circle cx="9" cy="7" r="2.4" fill="var(--icon-bg, var(--bg-0))" stroke="currentColor" strokeWidth={sw} />
        <circle cx="15" cy="17" r="2.4" fill="var(--icon-bg, var(--bg-0))" stroke="currentColor" strokeWidth={sw} />
      </>
    );
  if (name === "wheel") extra = <rect x="9.2" y="10.4" width="5.6" height="4.4" rx="1.5" fill="currentColor" />;
  if (name === "bed") extra = <circle cx="7" cy="11.8" r="1.9" fill="none" stroke="currentColor" strokeWidth={sw} />;
  return (
    <svg className={cls} viewBox="0 0 24 24" width={size} height={size} {...a11y}>
      <path d={STROKE[name]} fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
      {extra}
    </svg>
  );
}

/** A horizontal battery with its fill at `frac`. */
export function Battery({ frac, width = 18, height = 10 }: { frac: number; width?: number; height?: number }) {
  const nub = Math.max(2, height * 0.18);
  const inner = Math.max(1.5, (width - nub - 6) * Math.max(0, Math.min(1, frac)));
  return (
    <svg className="battery" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <rect x={0.75} y={0.75} width={width - nub - 1.5} height={height - 1.5} rx={height * 0.22} fill="none" stroke="currentColor" strokeWidth={1.5} />
      <rect x={width - nub} y={height * 0.32} width={nub} height={height * 0.36} rx={1} fill="currentColor" />
      <rect className="battery-fill" x={3} y={3} width={inner} height={height - 6} rx={height * 0.12} />
    </svg>
  );
}

/** The trip status as a pill: ON TRACK, WATCH or LATE. */
export function StatusPill({ tone }: { tone: Tone }) {
  return (
    <span className={`pill st-pill st-${tone}`}>
      <Glyph tone={tone} size={8} /> {TONE_WORD[tone]}
    </span>
  );
}
