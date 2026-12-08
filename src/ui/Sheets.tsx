import { useEffect, useState, useRef } from "react";
import { APP_DEFAULTS, DAY_ORDER, formatClock, type DayId, type PlanInput } from "../engine";
import { parseClock } from "../engine/model";
import type { DaySchedule } from "../rover/schedule";
import { appendLog } from "../rover/log";
import { gapWords, workRisk, type TrackReading } from "../rover/tracking";
import { cleanName } from "./Today";
import { Glyph, SOL, type Tone } from "./parts";
import { useWakeLock, type GpsState } from "./useDevice";
import { TruckSettings } from "./TruckPanel";

const FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

export function Sheet(props: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Move focus into the sheet, keep Tab inside it, and hand focus back on close.
    const opener = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !box.current) return;
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute("disabled"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row">
          <h2>{props.title}</h2>
          <button className="icon-btn" onClick={onClose}>
            CLOSE
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

const CHECK_KEY = "cyberrover-preflight-v1";

function readAll(): Record<string, boolean[]> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CHECK_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, boolean[]>) : {};
  } catch {
    return {};
  }
}

function readChecks(dayId: DayId, count: number): boolean[] {
  try {
    const all = readAll();
    const saved = all[dayId];
    if (Array.isArray(saved) && saved.length === count) return saved.map(Boolean);
  } catch {
    /* fall through */
  }
  return Array.from({ length: count }, () => false);
}

function writeChecks(dayId: DayId, checks: boolean[]): void {
  try {
    const all = readAll();
    all[dayId] = checks;
    localStorage.setItem(CHECK_KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

/** Pre-departure check. Ticks are kept per day, so closing the sheet doesn't lose them. */
export function Checklist(props: { schedule: DaySchedule; onClose: () => void }) {
  const { schedule } = props;
  const [done, setDone] = useState<boolean[]>(() => readChecks(schedule.dayId, schedule.checklist.length));
  const all = done.every(Boolean);
  const toggle = (i: number) => {
    setDone((d) => {
      const next = d.map((v, j) => (j === i ? !v : v));
      writeChecks(schedule.dayId, next);
      return next;
    });
  };
  return (
    <Sheet title={`${SOL[schedule.dayId]} pre-flight`} onClose={props.onClose}>
      {schedule.checklist.map((item, i) => (
        <button key={item.text} className={`check ${done[i] ? "done" : ""}`} aria-pressed={done[i]} onClick={() => toggle(i)}>
          <span className="box">{done[i] ? "✓" : ""}</span>
          <span>{item.text}</span>
        </button>
      ))}
      <p className={all ? "sub st-ok" : "note"} style={{ marginTop: 12 }}>
        {all
          ? "All set. Go."
          : "The pinch test: at his collarbone, you shouldn't be able to pinch any slack in the strap."}
      </p>
      {done.some(Boolean) && (
        <button
          className="btn ghost"
          onClick={() => {
            const cleared = done.map(() => false);
            setDone(cleared);
            writeChecks(schedule.dayId, cleared);
          }}
        >
          CLEAR
        </button>
      )}
    </Sheet>
  );
}

const DEP_LABEL: Record<DayId, string> = {
  WED: "Wed 16 leave",
  THU: "Thu 17 leave",
  FRI: "Fri 18 leave (locked)",
  MON: "Mon 28 leave",
  TUE: "Tue 29 leave",
  WEDR: "Wed 30 leave",
};

export function Settings(props: { input: PlanInput; setInput: (next: PlanInput) => void; onClose: () => void }) {
  const { input, setInput } = props;
  const set = (patch: Partial<PlanInput>) => setInput({ ...input, ...patch });
  const window = input.workWindow ?? { start: "13:00", end: "15:00" };
  const [windowNote, setWindowNote] = useState<string | null>(null);
  const [departNote, setDepartNote] = useState<string | null>(null);
  const setWindow = (start: string, end: string, movedStart = false) => {
    if (movedStart) {
      // Moving the start carries the end along, keeping the same length.
      const length = parseClock(window.end) - parseClock(window.start);
      const endMin = Math.min(23 * 60 + 59, parseClock(start) + length);
      end = `${String(Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
    }
    if (parseClock(end) <= parseClock(start)) {
      setWindowNote("LIVE has to end after it starts.");
      return;
    }
    setWindowNote(null);
    set({ workWindow: { start, end } });
  };
  return (
    <Sheet title="Mission settings" onClose={props.onClose}>
      <div className="field">
        <span className="label">Weather case</span>
        <div className="seg">
          <button className={input.scenario === "BASE" ? "on" : ""} onClick={() => set({ scenario: "BASE" })}>
            Normal · 2.3 mi/kWh
          </button>
          <button className={input.scenario === "COLD" ? "on" : ""} onClick={() => set({ scenario: "COLD" })}>
            Cold · 2.0 mi/kWh
          </button>
        </div>
      </div>
      <div className="field">
        <span className="label">Route around New York City</span>
        <div className="seg">
          <button className={input.route !== "I95" ? "on" : ""} onClick={() => set({ route: "BYPASS" })}>
            Tappan Zee (I-287)
          </button>
          <button className={input.route === "I95" ? "on" : ""} onClick={() => set({ route: "I95" })}>
            I-95 Bronx
          </button>
        </div>
      </div>
      {input.model !== "WORKBOOK" && (
        <div className="field">
          <span className="label">Thursday LIVE window at Florence</span>
          <div className="seg">
            <input type="time" aria-label="LIVE starts" value={window.start} onChange={(e) => e.target.value && setWindow(e.target.value, window.end, true)} />
            <input type="time" aria-label="LIVE ends" value={window.end} onChange={(e) => e.target.value && setWindow(window.start, e.target.value)} />
          </div>
          {windowNote && <span className="note warn-text">{windowNote}</span>}
          <span className="note">The truck stays parked and charging from arrival until LIVE ends. Kat handles the food run and walks Nash.</span>
        </div>
      )}
      <div className="field">
        <label className="label" htmlFor="soc-home">
          Charge leaving home · {Math.round(input.startSocWednesday * 100)}%
        </label>
        <input id="soc-home" type="range" min={50} max={100} step={5} value={Math.round(input.startSocWednesday * 100)} onChange={(e) => set({ startSocWednesday: Number(e.target.value) / 100 })} />
        <label className="label" htmlFor="soc-hotel">
          Charge leaving hotels · {Math.round(input.morningSoc * 100)}%
        </label>
        <input id="soc-hotel" type="range" min={50} max={100} step={5} value={Math.round(input.morningSoc * 100)} onChange={(e) => set({ morningSoc: Number(e.target.value) / 100 })} />
      </div>
      {DAY_ORDER.map((id) => (
        <div className="field row" key={id}>
          <label className="sub" htmlFor={`dep-${id}`}>
            {DEP_LABEL[id]}
          </label>
          <input
            id={`dep-${id}`}
            type="time"
            min="04:00"
            value={input.departures[id]}
            disabled={id === "FRI"}
            onChange={(e) => {
              // A start before 4:00 AM would read as the night before; hold it to the day shown.
              if (!e.target.value) return;
              if (parseClock(e.target.value) < 4 * 60) {
                setDepartNote("Departures before 4:00 AM aren't allowed; they'd read as the night before.");
                return;
              }
              setDepartNote(null);
              set({ departures: { ...input.departures, [id]: e.target.value } });
            }}
          />
        </div>
      ))}
      {departNote && <p className="note warn-text">{departNote}</p>}
      <TruckSettings />
      <details className="manual">
        <summary>Advanced</summary>
        <div className="field">
          <span className="label">Charging model</span>
          <div className="seg">
            <button className={input.model !== "WORKBOOK" ? "on" : ""} onClick={() => set({ model: "ROVER" })}>
              Rover
            </button>
            <button className={input.model === "WORKBOOK" ? "on" : ""} onClick={() => set({ model: "WORKBOOK" })}>
              Workbook
            </button>
          </div>
          <span className="note">Workbook mode reproduces the stress-test spreadsheet exactly, with its 90-minute Florence block.</span>
        </div>
      </details>
      <div className="btn-row">
        <button className="btn ghost" onClick={() => setInput(APP_DEFAULTS)}>
          RESET TO DEFAULTS
        </button>
      </div>
      <p className="note build-stamp">Build {typeof __BUILD__ === "string" ? __BUILD__ : "dev"}</p>
    </Sheet>
  );
}

/** The glance view: one status band, the gap, miles to the next stop, and two log buttons. Screen stays on. */
export function DriveMode(props: { schedule: DaySchedule; reading: TrackReading | null; gps: GpsState & { start: () => void }; onClose: () => void }) {
  const held = useWakeLock(true);
  const { schedule, reading, gps } = props;
  const last = schedule.stops[schedule.stops.length - 1];
  const tracked = reading?.onRoute ? reading : null;
  const next = schedule.stops.find((stop) => stop.kind !== "depart" && (tracked ? stop.mile > tracked.mile + 0.5 : true)) ?? last;
  const shift = tracked ? tracked.projectedArriveAbs - last.arriveAbs : 0;
  // An optional Brody break that comes before the next planned stop.
  const breakAhead =
    schedule.breaks
      .map((b) => b.suggestion)
      .find((b) => b.mile < next.mile && (tracked ? b.mile > tracked.mile + 0.5 : true)) ?? null;
  const milesToNext = tracked ? Math.max(0, next.mile - tracked.mile) : next.mile;
  const [logged, setLogged] = useState<string | null>(null);

  useEffect(() => {
    if (!gps.on) gps.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const risk = schedule.dayId === "THU" && tracked ? workRisk(schedule, reading) : null;
  let tone: Tone = "ok";
  let status = "ON PLAN";
  if (gps.error) {
    tone = "warn";
    status = "NO GPS";
  } else if (!reading) {
    tone = "warn";
    status = "WAITING FOR GPS";
  } else if (reading.offPlanClock) {
    tone = "warn";
    status = "NOT TODAY'S PLAN";
  } else if (!reading.onRoute) {
    tone = "warn";
    status = `${Math.round(reading.offRouteMiles)} MI OFF ROUTE`;
  } else if (risk && risk.level !== "ok") {
    // Before Florence on Thursday, LIVE is the deadline that matters.
    tone = risk.level === "late" ? "fail" : "warn";
    const m = Math.round(Math.abs(risk.marginMinutes));
    status = risk.level === "late" ? `LIVE · ${m} MIN LATE` : `LIVE · ${m} MIN TO SPARE`;
  } else if (tracked) {
    const gap = Math.round(tracked.gapMinutes);
    tone = gap > 45 ? "fail" : gap > 15 ? "warn" : "ok";
    status = tracked.parkedAt ? `PARKED · ON PLAN` : gapWords(gap).toUpperCase();
  }

  const log = (kind: "charge" | "arrive", action: string) => {
    const place = cleanName(kind === "arrive" ? last.name : tracked?.parkedAt ?? next.name);
    const text = `${action} ${place}`;
    appendLog({
      at: new Date().toISOString(),
      kind,
      text,
      lat: gps.point?.lat,
      lon: gps.point?.lon,
      gapMinutes: tracked ? Math.round(tracked.gapMinutes) : undefined,
    });
    setLogged(`${action[0].toUpperCase()}${action.slice(1)} logged`);
    setTimeout(() => setLogged(null), 2500);
  };

  return (
    <div className={`drive tone-${tone}`} role="dialog" aria-label="Drive mode">
      <div className="row">
        <span className="label">
          {SOL[schedule.dayId]} · DRIVE{held ? " · SCREEN ON" : ""}
        </span>
        <button className="icon-btn" onClick={props.onClose}>
          EXIT
        </button>
      </div>
      <div className="hud-band">
        <Glyph tone={tone} size={44} />
        <span>{status}</span>
      </div>
      <div className="cells">
        <div className="cell">
          <div className="k">NEXT · {cleanName(next.name).toUpperCase()}</div>
          <div className="v">{Math.round(milesToNext)} mi</div>
          <div className="s">
            {formatClock(next.arriveAbs + (tracked ? tracked.rawGapMinutes : 0))} ·{" "}
            {next.kind === "work"
              ? "LIVE work stop"
              : next.food
                ? "food run"
                : next.field
                  ? "Nash's throw"
                  : next.kind === "arrive"
                    ? "arrive"
                    : `${Math.round(next.minutes)} min stop`}
          </div>
        </div>
        {breakAhead && (
          <div className="cell">
            <div className="k">OPTIONAL BREAK · {cleanName(breakAhead.spot.name).toUpperCase()}</div>
            <div className="s">
              {Math.round(tracked ? Math.max(0, breakAhead.mile - tracked.mile) : breakAhead.mile)} mi ·{" "}
              {formatClock(breakAhead.atAbs + (tracked ? tracked.rawGapMinutes : 0))} · 15 min for Brody
            </div>
          </div>
        )}
        <div className="cell">
          <div className="k">ARRIVE</div>
          <div className="v">{formatClock(last.arriveAbs + shift)}</div>
        </div>
      </div>
      <div className="hud-actions">
        <button className="btn big" onClick={() => log("charge", "plugged in")}>
          PLUGGED IN
        </button>
        <button className="btn big" onClick={() => log("arrive", "arrived")}>
          ARRIVED
        </button>
      </div>
      <div className="note" aria-live="polite">
        {logged ?? (gps.error ? "Allow location for Rover in Chrome's site settings." : "Taps go to the mission log with time and place.")}
      </div>
    </div>
  );
}
