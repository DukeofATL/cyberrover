import { useEffect, useState } from "react";
import { APP_DEFAULTS, DAY_ORDER, formatClock, type DayId, type PlanInput } from "../engine";
import type { DaySchedule } from "../rover/schedule";
import { gapWords, type TrackReading } from "../rover/tracking";
import { SOL } from "./parts";
import { useWakeLock } from "./useDevice";

export function Sheet(props: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);
  return (
    <div className="sheet-backdrop" onClick={props.onClose}>
      <div className="sheet" role="dialog" aria-label={props.title} onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <h2>{props.title}</h2>
          <button className="icon-btn" onClick={props.onClose}>
            CLOSE
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

export function Checklist(props: { schedule: DaySchedule; onClose: () => void }) {
  const [done, setDone] = useState<boolean[]>(() => props.schedule.checklist.map(() => false));
  const all = done.every(Boolean);
  return (
    <Sheet title={`${SOL[props.schedule.dayId]} pre-departure`} onClose={props.onClose}>
      {props.schedule.checklist.map((item, i) => (
        <button key={item} className={`check ${done[i] ? "done" : ""}`} onClick={() => setDone((d) => d.map((v, j) => (j === i ? !v : v)))}>
          <span className="box">{done[i] ? "✓" : ""}</span>
          <span>{item}</span>
        </button>
      ))}
      <p className={all ? "sub st-ok" : "note"} style={{ marginTop: 12 }}>
        {all ? "All set. Go." : "Takes about 15 seconds. The pinch test: you shouldn't be able to pinch any slack in the strap at his collarbone."}
      </p>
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
      <div className="field">
        <span className="label">Charging model</span>
        <div className="seg">
          <button className={input.model !== "WORKBOOK" ? "on" : ""} onClick={() => set({ model: "ROVER" })}>
            By stall type
          </button>
          <button className={input.model === "WORKBOOK" ? "on" : ""} onClick={() => set({ model: "WORKBOOK" })}>
            Workbook
          </button>
        </div>
      </div>
      {input.model !== "WORKBOOK" && (
        <div className="field">
          <span className="label">Thursday LIVE window at Florence</span>
          <div className="seg">
            <input
              type="time"
              aria-label="LIVE starts"
              value={input.workWindow?.start ?? "13:00"}
              onChange={(e) => e.target.value && set({ workWindow: { start: e.target.value, end: input.workWindow?.end ?? "15:00" } })}
            />
            <input
              type="time"
              aria-label="LIVE ends"
              value={input.workWindow?.end ?? "15:00"}
              onChange={(e) => e.target.value && set({ workWindow: { start: input.workWindow?.start ?? "13:00", end: e.target.value } })}
            />
          </div>
          <span className="note">The truck stays parked and charging from arrival until LIVE ends. Kat handles food and Nash's throw.</span>
        </div>
      )}
      <div className="field" style={{ display: input.model === "WORKBOOK" ? undefined : "none" }}>
        <label className="label" htmlFor="florence">
          Florence work block (workbook) · {input.florenceMinutes} min
        </label>
        <input
          id="florence"
          type="range"
          min={30}
          max={180}
          step={15}
          value={input.florenceMinutes}
          onChange={(e) => set({ florenceMinutes: Number(e.target.value) })}
        />
        <span className="note">Charging happens inside this block, so it never drops below the charge time.</span>
      </div>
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
            value={input.departures[id]}
            disabled={id === "FRI"}
            onChange={(e) => e.target.value && set({ departures: { ...input.departures, [id]: e.target.value } })}
          />
        </div>
      ))}
      <div className="btn-row">
        <button className="btn ghost" onClick={() => setInput(APP_DEFAULTS)}>
          Reset to Wed A, Thu B, Mon Colonial Heights, Tue Pooler
        </button>
      </div>
    </Sheet>
  );
}

/** Three big numbers, screen kept awake. Built for a glance from the passenger seat or a stop. */
export function DriveMode(props: { schedule: DaySchedule; reading: TrackReading | null; onClose: () => void }) {
  const held = useWakeLock(true);
  const { schedule, reading } = props;
  const last = schedule.stops[schedule.stops.length - 1];
  const nowAbs = reading ? reading.plannedAbs + reading.gapMinutes : null;
  const next =
    schedule.stops.find((stop) => stop.kind !== "depart" && (reading ? stop.mile > reading.mile + 0.5 : true)) ?? last;
  const shift = reading?.onRoute ? reading.gapMinutes : 0;
  const milesToNext = reading?.onRoute ? Math.max(0, next.mile - reading.mile) : next.mile;
  return (
    <div className="drive" role="dialog" aria-label="Drive mode">
      <div className="row">
        <span className="label">
          {SOL[schedule.dayId]} · DRIVE {held ? "· SCREEN ON" : ""}
        </span>
        <button className="icon-btn" onClick={props.onClose}>
          EXIT
        </button>
      </div>
      <div className="cells">
        <div className="cell">
          <div className="k">NEXT STOP</div>
          <div className="v">{Math.round(milesToNext)} mi</div>
          <div className="s">
            {next.name} · {formatClock(next.arriveAbs + shift)}
          </div>
        </div>
        <div className="cell">
          <div className="k">ARRIVE</div>
          <div className="v">{formatClock(last.arriveAbs + shift)}</div>
          <div className="s">{reading?.onRoute ? gapWords(reading.gapMinutes) : "Start tracking on Today to read the gap"}</div>
        </div>
        <div className="cell">
          <div className="k">FAMILY AT NEXT STOP</div>
          <div className="v" style={{ fontSize: 30 }}>
            {next.tasks.filter((t) => t.who !== "Everyone").map((t) => t.who).filter((v, i, a) => a.indexOf(v) === i).join(" · ") || "—"}
          </div>
          <div className="s">{next.food ? "Food run here" : next.field ? "Nash's field here" : `${Math.round(next.minutes)} min stop`}</div>
        </div>
      </div>
      <div className="note">{nowAbs != null ? `Last fix ${formatClock(nowAbs)}` : "No GPS fix yet"}</div>
    </div>
  );
}
