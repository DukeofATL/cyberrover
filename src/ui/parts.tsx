import { useId } from "react";
import type { ReactNode } from "react";
import type { DayId } from "../engine";
import { MARK_LARGE, MARK_MEDIUM, MARK_SMALL, WORDMARK } from "./logoPaths";

export type Tone = "ok" | "warn" | "fail";

export const SOL: Record<DayId, string> = {
  WED: "SOL 01",
  THU: "SOL 02",
  FRI: "SOL 03",
  MON: "SOL 04",
  TUE: "SOL 05",
  WEDR: "SOL 06",
};

export const TONE_WORD: Record<Tone, string> = { ok: "NOMINAL", warn: "CAUTION", fail: "FAULT" };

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

export function Status({ tone }: { tone: Tone }) {
  return (
    <span className={`st-word st-${tone}`}>
      <Glyph tone={tone} size={10} /> {TONE_WORD[tone]}
    </span>
  );
}

/** The Rover mark: a flat Cybertruck wedge on notched rover wheels, wrapped in a Saturn ring.
 *  Paths come from design/logo.py. Fills come from CSS variables, so night mode recolours it.
 *  Small master (topbar, favicon) has solid wheels and one cyan ring; large adds the rose and E-ring bands. */
export function Patch({ master = "small", className = "patch" }: { master?: "small" | "medium" | "large"; className?: string }) {
  const id = useId().replace(/:/g, "");
  const m = master === "large" ? MARK_LARGE : master === "medium" ? MARK_MEDIUM : MARK_SMALL;
  const [x, y, w, h] = m.box;
  return (
    <svg className={`logo ${className}`} viewBox={`${x} ${y} ${w} ${h}`} aria-hidden="true">
      <defs>
        {m.layers.map((l, i) =>
          l.holes ? (
            <mask key={i} id={`lm${id}${i}`} maskUnits="userSpaceOnUse" x={x - 4} y={y - 4} width={w + 8} height={h + 8}>
              <rect x={x - 4} y={y - 4} width={w + 8} height={h + 8} fill="#fff" />
              <path d={l.holes} fill="#000" />
            </mask>
          ) : null,
        )}
      </defs>
      {m.layers.map((l, i) => (
        <path key={i} className={`lg-${l.tone}`} d={l.d} mask={l.holes ? `url(#lm${id}${i})` : undefined} />
      ))}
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

/** Arrival window: best to worst, likely as a white tick, the plan as a dust tick. */
export function RangeBar(props: {
  min: number;
  max: number;
  best: number;
  worst: number;
  likely: number;
  plan?: number;
  limit?: number;
  limitLabel?: string;
  left: ReactNode;
  right: ReactNode;
}) {
  const span = Math.max(1, props.max - props.min);
  const pct = (v: number) => `${Math.max(0, Math.min(100, ((v - props.min) / span) * 100))}%`;
  return (
    <div>
      <div className="rangebar" aria-hidden="true">
        <div className="track" />
        <div className="span" style={{ left: pct(props.best), width: `calc(${pct(props.worst)} - ${pct(props.best)})` }} />
        {props.limit != null && (
          <div className="limit" style={{ left: pct(props.limit) }}>
            {props.limitLabel && <span>{props.limitLabel}</span>}
          </div>
        )}
        {props.plan != null && <div className="tick plan" style={{ left: pct(props.plan) }} />}
        <div className="tick" style={{ left: pct(props.likely) }} />
      </div>
      <div className="range-legend">
        <span>{props.left}</span>
        <span>{props.right}</span>
      </div>
    </div>
  );
}

export function TabIcon({ name }: { name: "today" | "traverse" | "options" | "log" }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (name) {
    case "today":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8" {...common} />
          <path d="M12 7 V12 L15.5 14" {...common} />
        </svg>
      );
    case "traverse":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 19 C8 17 7 12 11 11 S16 6 20 5" {...common} strokeDasharray="2.5 2.5" />
          <circle cx="4" cy="19" r="1.8" fill="currentColor" />
          <path d="M20 2.5 L21 4.6 L23.2 4.8 L21.5 6.3 L22 8.5 L20 7.3 L18 8.5 L18.5 6.3 L16.8 4.8 L19 4.6 Z" fill="currentColor" />
        </svg>
      );
    case "options":
      // A fork in the road: three ways forward.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 21 V13 M12 13 L5 5 M12 13 V4 M12 13 L19 5" {...common} />
          <circle cx="5" cy="4.5" r="1.6" fill="currentColor" />
          <circle cx="12" cy="3.5" r="1.6" fill="currentColor" />
          <circle cx="19" cy="4.5" r="1.6" fill="currentColor" />
        </svg>
      );
    case "log":
      // Timestamped entries.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="5" cy="6" r="1.4" fill="currentColor" />
          <circle cx="5" cy="12" r="1.4" fill="currentColor" />
          <circle cx="5" cy="18" r="1.4" fill="currentColor" />
          <path d="M9 6 H20 M9 12 H18 M9 18 H15" {...common} />
        </svg>
      );
  }
}

export type StopIconName = "charge" | "work" | "food" | "throw" | "bed" | "alert";

/** Drawn stop icons in the tab icons' stroke style; they follow the text color, so Night mode dims them. */
export function StopIcon({ name, label }: { name: StopIconName; label: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  let body: ReactNode = null;
  switch (name) {
    case "charge":
      body = <path d="M13 3 L6 13 H11 L10 21 L18 10 H13 Z" {...common} />;
      break;
    case "work":
      body = (
        <>
          <rect x="4" y="5" width="16" height="11" rx="1.5" {...common} />
          <path d="M9 20 H15 M12 16 V20" {...common} />
          <circle cx="12" cy="10.5" r="1.8" fill="currentColor" />
        </>
      );
      break;
    case "food":
      body = <path d="M7 3 V10 M5 3 V8 Q5 10 7 10 Q9 10 9 8 V3 M7 10 V21 M16 21 V3 Q19 6 19 11 H16" {...common} />;
      break;
    case "throw":
      body = (
        <>
          <ellipse cx="12" cy="14" rx="8" ry="3" {...common} />
          <path d="M6 9 Q12 3 18 9" {...common} strokeDasharray="2 2.5" />
        </>
      );
      break;
    case "bed":
      body = <path d="M3 18 V7 M3 13 H21 V18 M3 10 H9 Q11 10 11 12 V13" {...common} />;
      break;
    case "alert":
      body = <path d="M12 4 L21 19 H3 Z M12 10 V14 M12 16.5 V16.6" {...common} />;
      break;
  }
  return (
    <svg className={`stop-icon si-${name}`} viewBox="0 0 24 24" width={18} height={18} role="img" aria-label={label}>
      {body}
    </svg>
  );
}
