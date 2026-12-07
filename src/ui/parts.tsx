import type { ReactNode } from "react";
import type { DayId } from "../engine";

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

/** Original hexagonal mission patch. */
export function Patch() {
  return (
    <svg className="patch" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 2 L28 9 V23 L16 30 L4 23 V9 Z" fill="none" stroke="var(--mars)" strokeWidth="2" />
      <circle cx="16" cy="17" r="6" fill="var(--mars)" opacity="0.85" />
      <path d="M7 22 Q16 12 25 22" fill="none" stroke="var(--dust)" strokeWidth="1.5" />
      <circle cx="22" cy="10" r="1.6" fill="var(--dust)" />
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
        {props.limit != null && <div className="limit" style={{ left: pct(props.limit) }} />}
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
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 20 V12 M5 12 L12 5 L19 12 M19 12 V20 M12 5 V20" {...common} />
        </svg>
      );
    case "log":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 6 H19 M5 12 H19 M5 18 H13" {...common} />
        </svg>
      );
  }
}
