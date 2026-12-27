import { lettersInShownOrder } from "./letters";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WEATHER_WORDS, weatherCase, weatherPatch } from "./weather";
import {
  DAY_ORDER,
  FRI_HARD_MIN,
  LIMIT_HOURS,
  SHORT_PLACE,
  formatClock,
  formatHours,
  parseClock,
  withChoice,
  type ChoiceDayId,
  type DayId,
  type PlanInput,
  type TripOdds,
} from "../engine";
import { BRODY_STRETCH_MIN, scheduleFlags, type DaySchedule } from "../rover/schedule";
import { CHOICE_DAYS } from "../state/whatIf";
import { townOf } from "./BatteryRoute";
import { Icon, SOL, type Tone } from "./parts";
import { DEP_DAY, Group, Slider, TimeField, clock24 } from "./Sheets";

/** "25 min later", "1 h 10 min earlier", or "same as plan" inside three minutes. */
export function shiftWords(minutes: number): string {
  const m = Math.round(minutes);
  if (Math.abs(m) < 3) return "same as plan";
  const h = Math.floor(Math.abs(m) / 60);
  const r = Math.abs(m) % 60;
  const amount = h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`;
  return `${amount} ${m > 0 ? "later" : "earlier"}`;
}

function shiftTone(minutes: number): Tone {
  return minutes > 2 ? "warn" : minutes < -2 ? "ok" : "ok";
}

function arriveOf(s: DaySchedule): number {
  return s.stops[s.stops.length - 1].arriveAbs;
}

function chargeMinutes(s: DaySchedule): number {
  return s.stops.filter((stop) => stop.kind === "charge" || stop.kind === "work").reduce((sum, stop) => sum + stop.chargeMin, 0);
}

function clockOf(abs: number): number {
  return ((abs % 1440) + 1440) % 1440;
}

/** What one day's numbers say, most important first: deadlines, then flags, then the softer notes. */
export function dayNotes(s: DaySchedule, input: PlanInput): { text: string; tone: Tone }[] {
  const notes: { text: string; tone: Tone }[] = [];
  const day = s.day;
  if (s.dayId === "FRI") {
    const late = clockOf(arriveOf(s)) > FRI_HARD_MIN;
    notes.push({ text: late ? "Misses Bethany by 7:00 PM" : "Bethany before 7:00 PM", tone: late ? "fail" : "ok" });
  }
  if (s.dayId === "THU" && day.workArrive && day.workArrive.windowStart != null) {
    const spare = day.workArrive.windowStart - day.workArrive.abs;
    const start = clock24(input.workWindow?.start ?? "13:00");
    notes.push(
      spare >= 0
        ? { text: `Santee ${formatClock(day.workArrive.abs)}, ${Math.round(spare)} min before LIVE at ${start}`, tone: spare < 20 ? "warn" : "ok" }
        : { text: `Santee ${formatClock(day.workArrive.abs)}, ${Math.round(-spare)} min after LIVE starts`, tone: "fail" },
    );
  }
  if (day.pushedByRest) notes.push({ text: `Leaves ${formatClock(day.departAbs)} to get 8 hours of rest`, tone: "warn" });
  const { flags } = scheduleFlags(s);
  const order: Record<string, number> = { fail: 0, warn: 1, info: 2 };
  for (const flag of [...flags].sort((a, b) => order[a.severity] - order[b.severity])) {
    if (flag.severity === "info") continue;
    if (notes.some((n) => n.text === flag.title)) continue;
    notes.push({ text: flag.title, tone: flag.severity === "fail" ? "fail" : "warn" });
  }
  if (s.longestStretch > BRODY_STRETCH_MIN) notes.push({ text: `Longest stretch for Brody ${formatHours(s.longestStretch / 60)} h`, tone: "warn" });
  return notes.slice(0, 3);
}

function oddsTone(share: number): Tone {
  return share >= 0.7 ? "ok" : share >= 0.4 ? "warn" : "fail";
}

/** How far the what-if sheet is pulled up. */
export type SheetSnap = "slim" | "half" | "full";
const SNAPS: SheetSnap[] = ["slim", "half", "full"];

/** After "Make this the plan": a bar in the sheet's place with Undo and Send to Kat. */
export function AppliedBar(props: { onUndo: () => void; onShare: () => void; onClose: () => void; note: string | null }) {
  const ref = useSheetHeight();
  return (
    <section className="wi-applied" aria-label="Plan changed" ref={ref}>
      <div className="row">
        <Icon name="check" size={18} />
        <span className="grow">These picks are now the plan.</span>
        <button className="icon-btn" onClick={props.onClose} aria-label="Close" title="Close">
          <Icon name="x" size={18} />
        </button>
      </div>
      <div className="btn-row">
        <button className="btn ghost" onClick={props.onUndo}>
          <Icon name="undo" size={18} />
          Undo
        </button>
        <button className="btn" onClick={props.onShare}>
          <Icon name="share" size={18} />
          Send to Kat
        </button>
      </div>
      {props.note && <p className="note">{props.note}</p>}
    </section>
  );
}

/** Publishes the sheet's height as --sheet-h, so the page and the map leave room for it. */
/**
 * Publishes the sheet's height for the page's bottom padding. While the sheet is slim it also reports
 * how far its top edge sits from the bottom of the screen, which is the line the day map stops at.
 */
function useSheetHeight(slim = false, onSlimGap?: (gap: number) => void) {
  const ref = useRef<HTMLElement | null>(null);
  const latest = useRef({ slim, onSlimGap });
  latest.current = { slim, onSlimGap };
  const publishRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => {
      const r = el.getBoundingClientRect();
      root.style.setProperty("--sheet-h", `${Math.round(r.height)}px`);
      const { slim: isSlim, onSlimGap: report } = latest.current;
      if (isSlim && report && r.height > 0) report(Math.round(window.innerHeight - r.top));
    };
    publishRef.current = publish;
    publish();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    watch?.observe(el);
    window.addEventListener("resize", publish);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", publish);
      root.style.removeProperty("--sheet-h");
    };
  }, []);
  useLayoutEffect(() => {
    if (slim) publishRef.current();
  }, [slim]);
  return ref;
}

function Clock({ abs }: { abs: number }) {
  const text = formatClock(abs);
  return (
    <>
      {text.replace(/ ([AP]M)$/, "")}
      <small>{text.slice(-2)}</small>
    </>
  );
}

/**
 * The what-if, as a sheet over the map. Slim shows the trip's three numbers, half adds the day on the
 * map, and full holds every setting. The map above it redraws with each change.
 */
export function WhatIfSheet(props: {
  sandbox: PlanInput;
  /** Days already driven. Their picks and times are fixed. */
  driven: ReadonlySet<DayId>;
  schedules: Record<DayId, DaySchedule>;
  planSchedules: Record<DayId, DaySchedule>;
  odds: TripOdds;
  planOdds: TripOdds;
  changed: boolean;
  shared: boolean;
  shareNote: string | null;
  /** The day the map shows. */
  dayId: DayId;
  snap: SheetSnap;
  onSnap: (snap: SheetSnap) => void;
  onChange: (next: PlanInput) => void;
  onApply: () => void;
  /** Hides the layer and keeps the picks for later. */
  onHide: () => void;
  /** Drops the picks. */
  onClear: () => void;
  onShare: () => void;
  /** Reports the slim sheet's top edge, as pixels from the bottom of the screen. */
  onSlimGap?: (gap: number) => void;
}) {
  const { sandbox, schedules, planSchedules, odds, snap } = props;
  const ref = useSheetHeight(snap === "slim", props.onSlimGap);
  const [timeNote, setTimeNote] = useState<string | null>(null);
  const grabFrom = useRef<number | null>(null);
  const swiped = useRef(false);
  const set = (patch: Partial<PlanInput>) => props.onChange({ ...sandbox, ...patch });
  const window = sandbox.workWindow ?? { start: "13:00", end: "15:00" };

  // A full sheet scrolls on its own; start it at the top each time it opens.
  useEffect(() => {
    if (snap === "full" && ref.current) ref.current.scrollTop = 0;
  }, [snap, ref]);

  const step = (by: number) => props.onSnap(SNAPS[Math.max(0, Math.min(SNAPS.length - 1, SNAPS.indexOf(snap) + by))]);

  const fri = arriveOf(schedules.FRI);
  const home = arriveOf(schedules.WEDR);
  const friShift = fri - arriveOf(planSchedules.FRI);
  const homeShift = home - arriveOf(planSchedules.WEDR);
  const returnOdds = Math.min(odds.days.MON.underLimit, odds.days.TUE.underLimit, odds.days.WEDR.underLimit);
  const planReturnOdds = Math.min(props.planOdds.days.MON.underLimit, props.planOdds.days.TUE.underLimit, props.planOdds.days.WEDR.underLimit);
  // The sheet leads with the night being looked at, so a tap on another ring moves the first number.
  const viewed = schedules[props.dayId];
  const viewedAt = arriveOf(viewed);
  const viewedShift = viewedAt - arriveOf(planSchedules[props.dayId]);
  const viewedLabel = props.dayId === "FRI" ? "BETHANY FRI" : props.dayId === "WEDR" ? "HOME WED 30" : SHORT_PLACE[props.dayId][sandbox.selections[props.dayId]].toUpperCase();
  const northbound = props.dayId === "MON" || props.dayId === "TUE" || props.dayId === "WEDR";
  // Beside it: the other end of this half of the trip, then the odds for this half. On the drive home
  // itself, the night before stands in, since that's the pick that moves the drive home.
  const tueAt = arriveOf(schedules.TUE);
  const second =
    props.dayId === "WEDR"
      ? { at: tueAt, shift: tueAt - arriveOf(planSchedules.TUE), label: `${SHORT_PLACE.TUE[sandbox.selections.TUE].toUpperCase()} TUE` }
      : props.dayId === "FRI" || props.dayId === "MON" || props.dayId === "TUE"
        ? { at: home, shift: homeShift, label: "HOME WED 30" }
        : { at: fri, shift: friShift, label: "BETHANY FRI" };
  const holds = northbound
    ? { share: returnOdds, plan: planReturnOdds, label: "RETURN HOLDS" }
    : { share: odds.northbound, plan: props.planOdds.northbound, label: "NORTH HOLDS" };
  const homeShown = props.dayId === "WEDR" || second.label === "HOME WED 30";
  const driveTotal = DAY_ORDER.reduce((sum, id) => sum + schedules[id].day.driveMinutes.likely, 0);
  const planDriveTotal = DAY_ORDER.reduce((sum, id) => sum + planSchedules[id].day.driveMinutes.likely, 0);

  const setDeparture = (id: DayId, value: string) => {
    if (parseClock(value) < 4 * 60) {
      setTimeNote("Departures before 4:00 AM aren't allowed, since they'd read as the night before.");
      return;
    }
    setTimeNote(null);
    set({ departures: { ...sandbox.departures, [id]: value } });
  };
  const setWindow = (start: string, end: string, movedStart = false) => {
    if (movedStart) {
      const length = parseClock(window.end) - parseClock(window.start);
      const endMin = Math.min(23 * 60 + 59, parseClock(start) + length);
      end = `${String(Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
    }
    if (parseClock(end) <= parseClock(start)) {
      setTimeNote("LIVE has to end after it starts.");
      return;
    }
    setTimeNote(null);
    set({ workWindow: { start, end } });
  };

  const dayRow = (id: DayId, withLeave: boolean) => {
    const s = schedules[id];
    const shift = arriveOf(s) - arriveOf(planSchedules[id]);
    const notes = dayNotes(s, sandbox);
    const low = Math.round(s.soc.lowest * 100);
    const locked = id === "FRI" || props.driven.has(id);
    return (
      <li key={id} className="wi-day">
        <div className="top">
          <span className="n">{SOL[id].replace("SOL ", "S")}</span>
          <span className="d">
            <b>{DEP_DAY[id]}</b> to {townOf(s.day.toName)}
          </span>
          <span className="t">{formatClock(arriveOf(s))}</span>
        </div>
        <div className="sub">
          <span className={`wi-shift ${shiftTone(shift)}`}>{shiftWords(shift)}</span>
          <span>
            {formatHours(s.day.driveHours.likely)} h drive · {Math.round(chargeMinutes(s))} min charging ·{" "}
            <span className={low < 20 ? "tone-warn" : ""}>low {low}%</span>
          </span>
        </div>
        {notes.length > 0 && (
          <ul className="wi-notes">
            {notes.map((note) => (
              <li key={note.text} className={`tone-${note.tone}`}>
                {note.text}
              </li>
            ))}
          </ul>
        )}
        {withLeave && (
          <div className={`dep wi-leave ${locked ? "locked" : ""}`}>
            <span className="d">
              Leave
              {id === "FRI" && <small>Locked</small>}
              {id !== "FRI" && props.driven.has(id) && <small>Driven</small>}
            </span>
            <TimeField id={`wi-day-dep-${id}`} label={`${DEP_DAY[id]} leave`} value={sandbox.departures[id]} locked={locked} onChange={(value) => setDeparture(id, value)} />
          </div>
        )}
      </li>
    );
  };

  const applyButton = (
    <button className="btn solid big" onClick={props.onApply} disabled={!props.changed}>
      {props.changed ? "Make this the plan" : "Same as your plan"}
    </button>
  );

  return (
    <section className={`wi wi-sheet ${snap}`} aria-label="What-if" ref={ref}>
      <button
        className="wi-grab"
        aria-label={snap === "slim" ? "Show the day" : snap === "half" ? "Show less" : "Show less"}
        aria-expanded={snap !== "slim"}
        onPointerDown={(e) => {
          grabFrom.current = e.clientY;
          swiped.current = false;
        }}
        onPointerUp={(e) => {
          if (grabFrom.current == null) return;
          const dy = e.clientY - grabFrom.current;
          grabFrom.current = null;
          if (Math.abs(dy) > 24) {
            swiped.current = true;
            step(dy < 0 ? 1 : -1);
          }
        }}
        onClick={() => {
          if (swiped.current) {
            swiped.current = false;
            return;
          }
          props.onSnap(snap === "slim" ? "half" : snap === "half" ? "slim" : "half");
        }}
      >
        <span className="bar" />
      </button>
      <div className="wi-head" onClick={snap === "slim" ? () => props.onSnap("half") : undefined}>
        <span className="pill wi-tag">
          <Icon name="split" size={13} /> WHAT-IF
        </span>
        <span className="grow">Typical traffic</span>
        <button
          className="icon-btn"
          onClick={(e) => {
            e.stopPropagation();
            props.onHide();
          }}
          aria-label="Hide the what-if"
          title="Hide the what-if"
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      {props.shared && snap !== "slim" && <p className="note">These picks came from a shared link. Make them the plan to keep them.</p>}

      <div className="wi-nums" onClick={snap === "slim" ? () => props.onSnap("half") : undefined}>
        <div className="big-num">
          <span className="v">
            <Clock abs={viewedAt} />
          </span>
          <span className="label">{viewedLabel}</span>
          <span className={`wi-shift ${shiftTone(viewedShift)}`}>{shiftWords(viewedShift)}</span>
        </div>
        <div className="big-num">
          <span className="v">
            <Clock abs={second.at} />
          </span>
          <span className="label">{second.label}</span>
          <span className={`wi-shift ${shiftTone(second.shift)}`}>{shiftWords(second.shift)}</span>
        </div>
        <div className="big-num">
          <span className={`v tone-${oddsTone(holds.share)}`}>
            {Math.round(holds.share * 100)}
            <small>%</small>
          </span>
          <span className="label">{holds.label}</span>
          <span className="wi-shift">plan {Math.round(holds.plan * 100)}%</span>
        </div>
      </div>

      {snap === "slim" && props.changed && <div className="btn-row wi-slim-apply">{applyButton}</div>}

      {snap === "half" && (
        <>
          <ul className="wi-today">{dayRow(props.dayId, true)}</ul>
          {!homeShown && (
            <p className="wi-home">
              <span>
                Home <b>Wed 30</b>
              </span>
              <span className="t">{formatClock(home)}</span>
              <span className={`wi-shift ${shiftTone(homeShift)}`}>{shiftWords(homeShift)}</span>
            </p>
          )}
          {timeNote && <p className="note alert-text">{timeNote}</p>}
          <div className="btn-row">
            {applyButton}
            <button className="btn ghost" onClick={() => props.onSnap("full")}>
              All settings
            </button>
          </div>
        </>
      )}

      {snap === "full" && (
        <>
          <p className="note">
            North holds means every day north stays under {LIMIT_HOURS} hours of driving and you reach Bethany by 7:00 PM Friday. The return stays under{" "}
            {LIMIT_HOURS} hours {Math.round(returnOdds * 100)}% of the time. Driving totals {formatHours(driveTotal / 60)} h,{" "}
            {formatHours(driveTotal / 60) === formatHours(planDriveTotal / 60)
              ? "same as plan"
              : shiftWords(Math.sign(driveTotal - planDriveTotal) * Math.max(3, Math.abs(driveTotal - planDriveTotal)))
                  .replace("later", "more")
                  .replace("earlier", "less")}
            .
          </p>

          <div className="wi-levers">
            <span className="label">Where each night ends</span>
            {CHOICE_DAYS.map((id) => {
              const locked = props.driven.has(id);
              return (
                <div className="wi-pick" key={id}>
                  <span className="d">
                    {DEP_DAY[id]}
                    {locked && <small>Driven</small>}
                  </span>
                  <div className="seg" role="group" aria-label={`Where ${DEP_DAY[id]} ends`}>
                    {lettersInShownOrder(id as ChoiceDayId).map((letter) => (
                      <button
                        key={letter}
                        className={sandbox.selections[id] === letter ? "on" : ""}
                        aria-pressed={sandbox.selections[id] === letter}
                        disabled={locked}
                        onClick={() => props.onChange(withChoice(sandbox, id as ChoiceDayId, letter))}
                      >
                        {SHORT_PLACE[id][letter]}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <Group icon="clock" title="Leave times" summary={DAY_ORDER.map((id) => clock24(sandbox.departures[id]).replace(/:00 /, " ")).join(" · ")}>
            {DAY_ORDER.map((id) => (
              <div className={`dep ${id === "FRI" || props.driven.has(id) ? "locked" : ""}`} key={id}>
                <span className="n">{SOL[id].replace("SOL ", "S")}</span>
                <span className="d">
                  {DEP_DAY[id]}
                  {id === "FRI" && <small>Locked</small>}
                  {id !== "FRI" && props.driven.has(id) && <small>Driven</small>}
                </span>
                <TimeField
                  id={`wi-dep-${id}`}
                  label={`${DEP_DAY[id]} leave`}
                  value={sandbox.departures[id]}
                  locked={id === "FRI" || props.driven.has(id)}
                  onChange={(value) => setDeparture(id, value)}
                />
              </div>
            ))}
          </Group>

          <Group
            icon="bolt"
            title="Charge, route and weather"
            summary={`Hotels ${Math.round(sandbox.morningSoc * 100)}% · ${sandbox.route === "I95" ? "I-95 Bronx" : "Tappan Zee"} · ${WEATHER_WORDS[weatherCase(sandbox)]}`}
          >
            {!props.driven.has("WED") && (
              <Slider id="wi-soc-home" label="Charge leaving home" value={Math.round(sandbox.startSocWednesday * 100)} onChange={(pct) => set({ startSocWednesday: pct / 100 })} />
            )}
            <Slider id="wi-soc-hotel" label="Charge leaving hotels" value={Math.round(sandbox.morningSoc * 100)} onChange={(pct) => set({ morningSoc: pct / 100 })} />
            <div className="field">
              <span className="label">Around New York City</span>
              <div className="seg">
                <button className={sandbox.route !== "I95" ? "on" : ""} onClick={() => set({ route: "BYPASS" })}>
                  Tappan Zee (I-287)
                </button>
                <button className={sandbox.route === "I95" ? "on" : ""} onClick={() => set({ route: "I95" })}>
                  I-95 Bronx
                </button>
              </div>
            </div>
            <div className="field">
              <span className="label">Weather</span>
              <div className="seg">
                {(["NORMAL", "NORTH", "COLD"] as const).map((which) => (
                  <button key={which} className={weatherCase(sandbox) === which ? "on" : ""} onClick={() => set(weatherPatch(which))}>
                    {which === "NORMAL" ? "Normal" : which === "NORTH" ? "Cold Fri, Mon" : "Cold all trip"}
                  </button>
                ))}
              </div>
            </div>
          </Group>

          {sandbox.model !== "WORKBOOK" && !props.driven.has("THU") && (
            <Group icon="live" title="LIVE in Santee" summary={`Thu 17 · ${clock24(window.start)} to ${clock24(window.end)}`}>
              <div className="live-times">
                <div className="field">
                  <span className="label">Starts</span>
                  <TimeField id="wi-live-start" label="LIVE starts" value={window.start} onChange={(value) => setWindow(value, window.end, true)} />
                </div>
                <span className="to">to</span>
                <div className="field">
                  <span className="label">Ends</span>
                  <TimeField id="wi-live-end" label="LIVE ends" value={window.end} onChange={(value) => setWindow(window.start, value)} />
                </div>
              </div>
            </Group>
          )}
          {timeNote && <p className="note alert-text">{timeNote}</p>}

          <div className="wi-days">
            <span className="label">Each day against your plan</span>
            <ul>{DAY_ORDER.map((id) => dayRow(id, false))}</ul>
          </div>
          <div className="btn-row">{applyButton}</div>
          <div className="btn-row">
            <button className="btn ghost" onClick={props.onClear}>
              Clear the what-if
            </button>
            <button className="btn ghost" onClick={props.onShare}>
              <Icon name="share" size={18} />
              Share picks
            </button>
          </div>
          {props.shareNote && <p className="note">{props.shareNote}</p>}
          <p className="note">Drive mode, GPS, the log and Share ETA stay on your plan until you make this the plan.</p>
        </>
      )}
    </section>
  );
}
