import { useEffect, useState, useRef } from "react";
import { WEATHER_WORDS, weatherCase, weatherPatch } from "./weather";
import { APP_DEFAULTS, DAY_ORDER, formatClock, type DayId, type PlanInput } from "../engine";
import { parseClock } from "../engine/model";
import { scheduleTone, type ChecklistItem, type DaySchedule } from "../rover/schedule";
import { appendLog } from "../rover/log";
import { gapWords, workRisk, type TrackReading } from "../rover/tracking";
import { useTruck } from "../truck/useTruck";
import { freshReading } from "../truck/charge";
import { useStalls } from "../truck/stalls";
import { cleanName, clockParts, OrderPanel } from "./Today";
import { orderAhead } from "../rover/orderahead";
import { Icon, SOL, StatusPill, type IconName, type Tone } from "./parts";
import { shortStop, townOf } from "./BatteryRoute";
import { useWakeLock, type GpsState } from "./useDevice";
import { TruckSettings, truckSummary } from "./TruckPanel";

const FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

export function Sheet(props: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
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
      <div ref={box} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={props.title} onClick={(e) => e.stopPropagation()}>
        <div className="grabber" aria-hidden="true" />
        <div className="sheet-head">
          <h2>{props.title}</h2>
          <span className="sub">{props.sub}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={20} />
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

const CHECK_ICON: Record<ChecklistItem["who"], IconName> = { Brody: "baby", Minnie: "cat", Nash: "paw", Truck: "truck", Supplies: "cup" };

function dayLabel(schedule: DaySchedule): string {
  return `${schedule.day.weekday.slice(0, 3)} ${Number(schedule.day.date.slice(8))}`;
}

/** Pre-departure check. Ticks are kept per day, so closing the sheet doesn't lose them. */
export function Checklist(props: { schedule: DaySchedule; onClose: () => void }) {
  const { schedule } = props;
  const truck = useTruck();
  const truckSoc = truck && freshReading(truck.reading, Date.now()) ? truck.reading.soc : null;
  const [done, setDone] = useState<boolean[]>(() => readChecks(schedule.dayId, schedule.checklist.length));
  const [info, setInfo] = useState<number | null>(null);
  const count = done.filter(Boolean).length;
  const all = count === done.length;
  const toggle = (i: number) => {
    setDone((d) => {
      const next = d.map((v, j) => (j === i ? !v : v));
      writeChecks(schedule.dayId, next);
      return next;
    });
  };
  return (
    <Sheet title="Pre-Rove" sub={dayLabel(schedule)} onClose={props.onClose}>
      <div className="progress" aria-live="polite">
        <span className="count">
          <b>{count}</b>of {done.length} done
        </span>
        <div className="segments" style={{ gridTemplateColumns: `repeat(${done.length}, 1fr)` }} aria-hidden="true">
          {done.map((on, i) => (
            <i key={i} className={on ? "on" : ""} />
          ))}
        </div>
      </div>
      {all && (
        <p className="all-clear">
          <Icon name="check" size={18} /> All set. Go.
        </p>
      )}
      {schedule.checklist.map((item, i) => {
        const sub = item.who === "Truck" && truckSoc != null ? `${Math.round(truckSoc)}% from truck` : item.sub;
        return (
          <div key={item.text} className={`check ${done[i] ? "done" : ""}`}>
            <span className="disc" aria-hidden="true">
              <Icon name={CHECK_ICON[item.who]} size={20} />
            </span>
            <span>
              <span className="t" style={{ display: "block" }}>
                {item.text}
              </span>
              {sub && (
                <span className={`s ${item.who === "Truck" && truckSoc != null ? "charge-text" : ""}`}>
                  {sub}
                  {item.info && (
                    <button onClick={() => setInfo(info === i ? null : i)} aria-expanded={info === i} aria-label="What's the pinch test?">
                      <Icon name="info" size={16} />
                    </button>
                  )}
                </span>
              )}
            </span>
            <button className="box" aria-pressed={done[i]} aria-label={item.text} onClick={() => toggle(i)}>
              {done[i] && <Icon name="check" size={20} />}
            </button>
            {info === i && item.info && <p className="info">{item.info}</p>}
          </div>
        );
      })}
      <div className="btn-row" style={{ marginTop: 16 }}>
        <button className="btn solid big wide" onClick={props.onClose}>
          Done
        </button>
      </div>
      {done.some(Boolean) && (
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button
            className="btn ghost wide"
            onClick={() => {
              const cleared = done.map(() => false);
              setDone(cleared);
              writeChecks(schedule.dayId, cleared);
            }}
          >
            Clear ticks
          </button>
        </div>
      )}
    </Sheet>
  );
}

export const DEP_DAY: Record<DayId, string> = {
  WED: "Wed 16",
  THU: "Thu 17",
  FRI: "Fri 18",
  MON: "Mon 28",
  TUE: "Tue 29",
  WEDR: "Wed 30",
};

/** "17:00" as "5:00 PM". */
export function clock24(value: string): string {
  return formatClock(parseClock(value));
}

export function Group(props: { icon: IconName; title: string; summary: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="group" open={props.open}>
      <summary>
        <span className="disc" aria-hidden="true">
          <Icon name={props.icon} size={20} />
        </span>
        <span>
          <span className="t" style={{ display: "block" }}>
            {props.title}
          </span>
          <span className="s">{props.summary}</span>
        </span>
        <Icon name="chevd" size={18} />
      </summary>
      <div className="body">{props.children}</div>
    </details>
  );
}

export function Slider(props: { id: string; label: string; value: number; onChange: (pct: number) => void }) {
  return (
    <div className="slider field">
      <div className="row">
        <label htmlFor={props.id}>{props.label}</label>
        <b>{props.value}%</b>
      </div>
      <input id={props.id} type="range" min={50} max={100} step={5} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
      <div className="ends">
        <span>50%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

export function TimeField(props: { id: string; label: string; value: string; locked?: boolean; onChange: (value: string) => void }) {
  return (
    <label className={`time-field ${props.locked ? "locked" : ""}`} htmlFor={props.id}>
      {props.locked && <Icon name="lock" size={16} />}
      {clock24(props.value)}
      <input
        id={props.id}
        type="time"
        aria-label={props.label}
        min="04:00"
        value={props.value}
        disabled={props.locked}
        onChange={(e) => e.target.value && props.onChange(e.target.value)}
      />
    </label>
  );
}

export function Settings(props: { input: PlanInput; setInput: (next: PlanInput) => void; onClose: () => void }) {
  const { input, setInput } = props;
  const truck = useTruck();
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
  const routeWords = input.route === "I95" ? "I-95 Bronx" : "Tappan Zee (I-287)";
  const caseWords = WEATHER_WORDS[weatherCase(input)];
  return (
    <Sheet title="Settings" onClose={props.onClose}>
      <Group icon="truck" title="Truck" summary={truckSummary(truck)} open>
        <TruckSettings>
          <Slider
            id="soc-home"
            label="Charge leaving home"
            value={Math.round(input.startSocWednesday * 100)}
            onChange={(pct) => set({ startSocWednesday: pct / 100 })}
          />
          <Slider id="soc-hotel" label="Charge leaving hotels" value={Math.round(input.morningSoc * 100)} onChange={(pct) => set({ morningSoc: pct / 100 })} />
        </TruckSettings>
      </Group>

      <Group icon="map" title="Route" summary={`${routeWords} · ${caseWords}`}>
        <div className="field">
          <span className="label">Around New York City</span>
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
          <span className="label">Weather case</span>
          <div className="seg">
            {(["NORMAL", "NORTH", "COLD"] as const).map((which) => (
              <button key={which} className={weatherCase(input) === which ? "on" : ""} onClick={() => set(weatherPatch(which))}>
                {which === "NORMAL" ? "Normal" : which === "NORTH" ? "Cold Fri, Mon" : "Cold all trip"}
              </button>
            ))}
          </div>
        </div>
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
      </Group>

      <Group icon="clock" title="Departures" summary="Six days · Fri 18 locked" open>
        <div>
          {DAY_ORDER.map((id) => (
            <div className={`dep ${id === "FRI" ? "locked" : ""}`} key={id}>
              <span className="n">{SOL[id].replace("SOL ", "S")}</span>
              <span className="d">
                {DEP_DAY[id]}
                {id === "FRI" && <small>Locked</small>}
              </span>
              <TimeField
                id={`dep-${id}`}
                label={`${DEP_DAY[id]} leave`}
                value={input.departures[id]}
                locked={id === "FRI"}
                onChange={(value) => {
                  // A start before 4:00 AM would read as the night before; hold it to the day shown.
                  if (parseClock(value) < 4 * 60) {
                    setDepartNote("Departures before 4:00 AM aren't allowed, since they'd read as the night before.");
                    return;
                  }
                  setDepartNote(null);
                  set({ departures: { ...input.departures, [id]: value } });
                }}
              />
            </div>
          ))}
        </div>
        {departNote && <p className="note alert-text">{departNote}</p>}
      </Group>

      {input.model !== "WORKBOOK" && (
        <Group icon="live" title="LIVE" summary={`Thu 17 at Florence · ${clock24(window.start).replace(/ [AP]M$/, "")} to ${clock24(window.end)}`} open>
          <div className="live-times">
            <div className="field">
              <span className="label">Starts</span>
              <TimeField id="live-start" label="LIVE starts" value={window.start} onChange={(value) => setWindow(value, window.end, true)} />
            </div>
            <span className="to">to</span>
            <div className="field">
              <span className="label">Ends</span>
              <TimeField id="live-end" label="LIVE ends" value={window.end} onChange={(value) => setWindow(window.start, value)} />
            </div>
          </div>
          {windowNote && <p className="note alert-text">{windowNote}</p>}
          <p className="info-line">
            <Icon name="info" size={16} />
            The truck stays parked and charging until LIVE ends. Kat handles the food run and walks Nash.
          </p>
        </Group>
      )}

      <div className="btn-row">
        <button className="btn ghost big wide" onClick={() => setInput(APP_DEFAULTS)}>
          Reset to defaults
        </button>
      </div>
      <p className="note build-stamp">Build {typeof __BUILD__ === "string" ? __BUILD__ : "dev"}</p>
    </Sheet>
  );
}

/** The glance view: the next stop big, the hotel arrival, and three log buttons. Screen stays on. */
export function DriveMode(props: {
  schedule: DaySchedule;
  reading: TrackReading | null;
  gps: GpsState & { start: () => void; stop?: () => void };
  nowAbs: number;
  onClose: () => void;
}) {
  const held = useWakeLock(true);
  const { schedule, reading, gps } = props;
  const last = schedule.stops[schedule.stops.length - 1];
  const tracked = reading?.onRoute ? reading : null;
  const next = schedule.stops.find((stop) => stop.kind !== "depart" && (tracked ? stop.mile > tracked.mile + 0.5 : true)) ?? last;
  const shift = tracked ? tracked.projectedArriveAbs - last.arriveAbs : 0;
  // An optional Brody break that comes before the next planned stop.
  const breakAhead =
    schedule.breaks.map((b) => b.suggestion).find((b) => b.mile < next.mile && (tracked ? b.mile > tracked.mile + 0.5 : true)) ?? null;
  // The same order-ahead card as Today, timed by tracking: work-window stops move by the raw gap, the rest by the arrival shift.
  const orderCard = orderAhead(
    schedule,
    props.nowAbs,
    (stop) => stop.arriveAbs + (tracked ? (stop.kind === "arrive" ? shift : tracked.rawGapMinutes) : 0),
    tracked ? tracked.mile : null,
  );
  const [logged, setLogged] = useState<string | null>(null);
  const stalls = useStalls(next.point, next.kind === "charge" || next.kind === "work");
  const truck = useTruck();
  const truckNow = truck && freshReading(truck.reading, Date.now()) ? truck.reading : null;

  useEffect(() => {
    if (!gps.on) gps.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const risk = schedule.dayId === "THU" && tracked ? workRisk(schedule, reading) : null;
  let tone: Tone = scheduleTone(schedule);
  let status: string | null = null;
  // The red edge is for running late on the road, not for a plan that was already tight.
  let late = false;
  if (gps.error) status = "No GPS. Allow location for Rover in Chrome's site settings.";
  else if (!reading) status = "Waiting for GPS.";
  else if (reading.offPlanClock) status = "The clock is far from today's plan.";
  else if (!reading.onRoute) status = `${Math.round(reading.offRouteMiles)} mi off route.`;
  else if (risk && risk.level !== "ok") {
    // Before Florence on Thursday, LIVE is the deadline that matters.
    tone = risk.level === "late" ? "fail" : "warn";
    late = risk.level === "late";
    const m = Math.round(Math.abs(risk.marginMinutes));
    status = risk.level === "late" ? `LIVE · ${m} min late.` : `LIVE · ${m} min to spare.`;
  } else if (tracked) {
    const gap = Math.round(tracked.gapMinutes);
    tone = gap > 45 ? "fail" : gap > 15 ? "warn" : "ok";
    late = gap > 45;
    status = tracked.parkedAt ? `Parked at ${cleanName(tracked.parkedAt)}.` : `${gapWords(gap)}.`;
  }

  const log = (kind: "charge" | "arrive" | "stop", action: string, label: string) => {
    const place = cleanName(kind === "arrive" ? last.name : (tracked?.parkedAt ?? next.name));
    const text = kind === "stop" ? action : `${action} ${place}`;
    appendLog({
      at: new Date().toISOString(),
      kind,
      text,
      lat: gps.point?.lat,
      lon: gps.point?.lon,
      gapMinutes: tracked ? Math.round(tracked.gapMinutes) : undefined,
      soc: truckNow?.soc != null ? truckNow.soc / 100 : undefined,
      odoMi: truckNow?.odometerMi ?? undefined,
    });
    setLogged(`${label} logged.`);
    setTimeout(() => setLogged(null), 2500);
  };

  const charge = next.kind === "charge" || next.kind === "work";
  const right =
    next.kind === "work" ? "LIVE WORK STOP" : charge ? `${Math.round(next.chargeMin)} MIN CHARGE` : next.kind === "arrive" ? "OVERNIGHT" : `${Math.round(next.minutes)} MIN STOP`;
  const nextAt = clockParts(next.arriveAbs + (tracked ? (next.kind === "arrive" ? shift : tracked.rawGapMinutes) : 0));
  const arrive = clockParts(last.arriveAbs + shift);
  const total = schedule.totalMiles;
  const at = (mile: number) => `${Math.max(0, Math.min(100, (mile / total) * 100))}%`;
  const whereEnd = last.nodeId === "DEST" ? "Bethany" : last.nodeId === "ORIGIN" ? "home" : "hotel";
  const gpsWord = gps.error ? "NO GPS" : gps.on ? "GPS ON" : "GPS OFF";

  return (
    <div className={`drive ${late ? "tone-fail" : ""}`} role="dialog" aria-label="Drive mode">
      <div className="drive-head">
        <Icon name="wheel" size={26} />
        <span className="t">Drive</span>
        <span className="s">
          {SOL[schedule.dayId].replace("SOL ", "S")}
          {held ? " · screen on" : ""}
        </span>
        <button className="pill neutral" onClick={gps.on ? gps.stop : gps.start} aria-pressed={gps.on}>
          <Icon name="loc" size={13} /> {gpsWord}
        </button>
        <button className="icon-btn" onClick={props.onClose} aria-label="Leave drive mode">
          <Icon name="x" size={20} />
        </button>
      </div>

      <section className="panel" aria-label="Next stop">
        <div className="row">
          <span className="label">Next stop</span>
          <span className="label">{right}</span>
        </div>
        <div className="next-name">
          <span className={`disc ${charge ? "charge" : ""}`}>
            <Icon name={next.kind === "arrive" ? (next.nodeId === "ORIGIN" ? "home" : "bed") : next.kind === "work" ? "live" : "bolt"} size={24} />
          </span>
          {next.kind === "arrive" ? townOf(next.name) : shortStop(next)}
        </div>
        {stalls && (
          <div className={`drive-stalls ${stalls.tone}`}>
            <Icon name="bolt" size={15} /> {stalls.text}
          </div>
        )}
        <div className="drive-nums">
          <div>
            <div className="v huge">
              {Math.round(tracked ? Math.max(0, next.mile - tracked.mile) : next.mile)}
              <small>mi</small>
            </div>
            <div className="label">{tracked ? "TO GO" : "MILE MARKER"}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="v med">
              {nextAt.t}
              <small>{nextAt.ap}</small>
            </div>
            <div className="label">THERE AT</div>
          </div>
        </div>
        <div className="strip" aria-hidden="true">
          <div className="line">
            <i style={{ width: at(tracked?.mile ?? 0) }} />
          </div>
          <span className="pt" style={{ left: "0%" }} />
          {schedule.breaks.map(({ suggestion: b }) => (
            <span key={b.mile} className="pt brk" style={{ left: at(b.mile) }}>
              <Icon name={tracked && b.mile < tracked.mile ? "check" : "baby"} size={11} />
            </span>
          ))}
          {schedule.stops
            .filter((s) => s.kind === "charge" || s.kind === "work")
            .map((s) => (
              <span key={s.id} className="pt charge" style={{ left: at(s.mile) }}>
                <Icon name={tracked && s.mile < tracked.mile ? "check" : "bolt"} size={12} />
              </span>
            ))}
          <span className="pt end" style={{ left: "100%" }}>
            <Icon name="bed" size={12} />
          </span>
          {tracked && <span className="pt me" style={{ left: at(tracked.mile) }} />}
        </div>
        <div className="strip-legend">
          <span>{`Mile ${Math.round(tracked?.mile ?? 0)} of ${Math.round(total)}`}</span>
          <span>
            {whereEnd === "hotel" ? "Hotel" : whereEnd === "home" ? "Home" : "Bethany"} {Math.round(tracked ? Math.max(0, total - tracked.mile) : total)} mi
          </span>
        </div>
        {breakAhead && (
          <div className="drive-break">
            <Icon name="baby" size={16} /> Optional Brody break ·{" "}
            {Math.round(tracked ? Math.max(0, breakAhead.mile - tracked.mile) : breakAhead.mile)} mi{tracked ? " to go" : ""} ·{" "}
            {formatClock(breakAhead.atAbs + (tracked ? tracked.rawGapMinutes : 0))}
          </div>
        )}
      </section>

      {orderCard && <OrderPanel card={orderCard} />}

      <section className="panel" aria-label="Arrival">
        <div className="row">
          <span className="label">Arrive {whereEnd}</span>
          <StatusPill tone={tone} />
        </div>
        <div className="drive-nums" style={{ marginTop: 8 }}>
          <div className="v huge">
            {arrive.t}
            <small>{arrive.ap}</small>
          </div>
        </div>
        <p className="sub">{cleanName(last.name)}</p>
        {status && <p className={`sub ${tone === "fail" ? "alert-text" : ""}`}>{status}</p>}
      </section>

      <div className="drive-acts">
        <button className="drive-act primary" onClick={() => log("charge", "plugged in", "Plugged in")}>
          <span className="disc">
            <Icon name="bolt" size={24} />
          </span>
          Plugged in
        </button>
        <button className="drive-act" onClick={() => log("arrive", "arrived", "Arrived")}>
          <span className="disc">
            <Icon name="bed" size={24} />
          </span>
          Arrived
        </button>
        <button className="drive-act" onClick={() => log("stop", "Brody fed", "Brody fed")}>
          <span className="disc">
            <Icon name="bottle" size={24} />
          </span>
          Brody fed
        </button>
      </div>
      <div className="foot" aria-live="polite">
        {logged ?? "Taps go to the log with the time and place."}
      </div>
    </div>
  );
}
