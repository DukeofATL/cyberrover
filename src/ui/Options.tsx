import { inShownOrder, shownLetter } from "./letters";
import { useMemo, useState } from "react";
import {
  LIMIT_HOURS,
  SHORT_PLACE,
  dayById,
  formatClock,
  formatHoursUnit,
  optionOdds,
  planTrip,
  withChoice,
  type ChoiceDayId,
  type DayId,
  type Letter,
  type PlanInput,
  type TripPlan,
} from "../engine";
import type { DaySchedule } from "../rover/schedule";
import { Glyph, Icon, RoverRing, SOL, type Tone } from "./parts";
import { shortStop } from "./BatteryRoute";
import { cleanName } from "./Today";

const DAYS: { id: ChoiceDayId; weekday: string; scored: DayId[] }[] = [
  { id: "WED", weekday: "Wednesday", scored: ["WED", "THU", "FRI"] },
  { id: "THU", weekday: "Thursday", scored: ["THU", "FRI"] },
  { id: "MON", weekday: "Monday", scored: ["MON", "TUE"] },
  { id: "TUE", weekday: "Tuesday", scored: ["TUE", "WEDR"] },
];

const LETTERS = ["A", "B", "C"] as const;
/** The bars run to 10 hours, so the 8.5-hour line sits at 85%. */
const BAR_HOURS = 10;

function oddsTone(pct: number): Tone {
  return pct >= 70 ? "ok" : pct >= 40 ? "warn" : "fail";
}

function hoursTone(h: number): Tone {
  return h > LIMIT_HOURS ? "fail" : h >= 8 ? "warn" : "ok";
}

export function Options(props: {
  input: PlanInput;
  /** The live plan Today shows; the current pick reads from it so both screens agree. */
  livePlan: TripPlan;
  /** True once live traffic has loaded for the current picks, so the pick's time can be called live. */
  isLive: boolean;
  schedules: Record<DayId, DaySchedule>;
  /** The day picked in the strip above, shown first when it has a choice. */
  dayId: DayId;
  onPick: (day: ChoiceDayId, letter: Letter) => void;
  /** Opens the pick on the Traverse map as a what-if, without changing the plan. */
  onTry: (day: ChoiceDayId, letter: Letter) => void;
}) {
  const { input, livePlan, schedules } = props;
  const [showKey, setShowKey] = useState(false);
  // The pick each day had before the last tap, so a tap that changed the plan can be undone.
  const [undo, setUndo] = useState<Partial<Record<ChoiceDayId, Letter>>>({});
  const odds = useMemo(() => {
    const out = {} as Record<ChoiceDayId, ReturnType<typeof optionOdds>>;
    for (const day of DAYS) out[day.id] = optionOdds(input, day.id, 300);
    return out;
  }, [input]);
  const alts = useMemo(() => {
    const out = {} as Record<ChoiceDayId, Record<Letter, TripPlan>>;
    for (const day of DAYS) {
      out[day.id] = {} as Record<Letter, TripPlan>;
      for (const letter of LETTERS) out[day.id][letter] = planTrip(withChoice(input, day.id, letter));
    }
    return out;
  }, [input]);
  const order = [...DAYS].sort((a, b) => (a.id === props.dayId ? -1 : b.id === props.dayId ? 1 : 0));

  return (
    <div className="screen">
      <button className="keyline" onClick={() => setShowKey((v) => !v)} aria-expanded={showKey}>
        <Icon name="info" size={18} />
        <span className="grow">Trip odds: every day stays under 8.5 h</span>
        <Icon name="chev" size={16} />
      </button>
      {showKey && (
        <section className="panel">
          <p className="sub">
            Each % is the share of 300 simulated runs, with drive times drawn from each day's best-to-worst window, where every day the pick touches stays under
            8.5 hours of driving. Wednesday's picks also need Bethany before 7:00 PM on Friday. The bars show each of those days against the dashed 8.5-hour line.
          </p>
          <p className="note">
            Other picks use typical traffic and charging. Your current pick shows its live ETA and hours, the same as Today, so it can differ from the typical
            numbers by a few minutes.
          </p>
        </section>
      )}
      {order.map((d) => {
        const picked = input.selections[d.id];
        const choice = picked;
        const rows = LETTERS.map((letter) => {
          const isPicked = picked === letter;
          // The current pick reads from the same plan as Today, so the two screens agree.
          const source = isPicked ? livePlan : alts[d.id][letter];
          const day = dayById(source, d.id);
          const run = odds[d.id][letter];
          const holds = d.scored.reduce((p, id) => Math.min(p, run.days[id].underLimit), 1);
          const fri = run.days.FRI.byHardLock ?? 1;
          const pct = Math.round((d.scored.includes("FRI") ? Math.min(holds, run.northbound, fri) : holds) * 100);
          const stops = schedules[d.id].stops;
          const arriveAbs = isPicked ? stops[stops.length - 1].arriveAbs : day.arriveAbs.likely;
          // Thursday's 1 PM LIVE is the one fixed time on the way north, so flag picks that can't make it.
          const live = d.scored.includes("THU") ? run.days.THU.byLive : undefined;
          const liveTag = live == null ? null : live < 0.5 ? "Misses LIVE" : live < 0.8 ? "LIVE at risk" : null;
          return { letter, source, day, pct, isPicked, arriveAbs, liveTag };
        });
        const before = undo[d.id];
        return (
          <section className="panel opt-day" key={d.id} aria-label={`Where ${d.weekday} ends`}>
            <span className="label">
              {SOL[d.id]} · Where {d.weekday} ends
            </span>
            <RouteLine
              start={shortStop(schedules[d.id].stops[0])}
              toward={d.id === "MON" || d.id === "TUE" ? "Home" : "Bethany"}
              ends={rows.map((r) => ({ letter: r.letter, label: shownLetter(d.id, r.letter), miles: r.day.miles, tone: oddsTone(r.pct), chosen: r.letter === choice }))}
              charges={schedules[d.id].stops.filter((s) => s.kind === "charge" || s.kind === "work").map((s) => s.mile)}
            />
            <div className="divider" />
            {inShownOrder(d.id, rows).map((r) => (
              <button
                key={r.letter}
                className={`opt ${r.isPicked ? "picked" : ""} ${r.letter === choice ? "sel" : ""}`}
                onClick={() => {
                  if (r.isPicked) return;
                  // A tap is the pick: Today switches to this hotel straight away, with Undo below.
                  props.onPick(d.id, r.letter);
                  setUndo((u) => ({ ...u, [d.id]: u[d.id] ?? picked }));
                }}
                aria-pressed={r.letter === choice}
              >
                <span className="letter">{shownLetter(d.id, r.letter)}</span>
                <span>
                  <span className="name">
                    {SHORT_PLACE[d.id][r.letter]}
                    {r.day.placeholder ? ", hotel not booked" : ""}
                  </span>
                  {!r.day.placeholder && <span className="hotel">{cleanName(r.day.toName)}</span>}
                  <span className="facts">
                    {r.isPicked && props.isLive ? "Live ETA " : "Arrive "}
                    <b>{formatClock(r.arriveAbs)}</b> · {formatHoursUnit(r.day.driveHours.likely)}
                  </span>
                  {r.liveTag && (
                    <span className="opt-tag">
                      <Icon name="live" size={13} /> {r.liveTag}
                    </span>
                  )}
                </span>
                <span className={`odds st-${oddsTone(r.pct)}`} aria-label={`${r.pct}% trip odds`}>
                  <Glyph tone={oddsTone(r.pct)} size={12} />
                  {r.pct}%<small>trip</small>
                </span>
                <span className="daybars">
                  {d.scored.map((id) => {
                    const sd = dayById(r.source, id);
                    const h = sd.driveHours.likely;
                    const tone = hoursTone(h);
                    return (
                      <span className="daybar" key={id}>
                        <span className="h">
                          <span className="label">{sd.weekday.slice(0, 3).toUpperCase()}</span>
                          <b className={tone === "fail" ? "st-fail" : ""}>{formatHoursUnit(h)}</b>
                        </span>
                        <span className="track">
                          <i className={tone === "fail" ? "over" : tone === "warn" ? "near" : ""} style={{ width: `${Math.min(100, (h / BAR_HOURS) * 100)}%` }} />
                          <b style={{ left: `${(LIMIT_HOURS / BAR_HOURS) * 100}%` }} />
                        </span>
                      </span>
                    );
                  })}
                </span>
              </button>
            ))}
            {before && before !== picked && (
              <div className="confirm-bar applied">
                <span className="grow sub">Today now shows {SHORT_PLACE[d.id][picked]}.</span>
                <button
                  className="btn ghost"
                  onClick={() => {
                    props.onPick(d.id, before);
                    setUndo((u) => ({ ...u, [d.id]: undefined }));
                  }}
                >
                  Undo, back to {SHORT_PLACE[d.id][before]}
                </button>
              </div>
            )}
            <button className="btn ghost wide try-map" onClick={() => props.onTry(d.id, choice)}>
              <Icon name="split" size={18} />
              Try on the map
            </button>
          </section>
        );
      })}
      <RoverRing />
    </div>
  );
}

/** Where each pick ends along the day's road, with the current pick's charge stops. */
function RouteLine(props: { start: string; toward: string; ends: { letter: Letter; label?: string; miles: number; tone: Tone; chosen: boolean }[]; charges: number[] }) {
  const W = 326;
  const x0 = 12;
  const x1 = W - 16;
  const max = Math.max(...props.ends.map((e) => e.miles), 1);
  const x = (mile: number) => x0 + (Math.min(mile, max) / max) * (x1 - x0);
  const y = 44;
  const color: Record<Tone, string> = { ok: "var(--go)", warn: "var(--watch)", fail: "var(--nogo)" };
  // Keep the end circles apart when two picks end close together.
  const sorted = [...props.ends].sort((a, b) => a.miles - b.miles);
  const pos = new Map<Letter, number>();
  let last = -Infinity;
  for (const e of sorted) {
    const at = Math.max(x(e.miles), last + 30);
    pos.set(e.letter, at);
    last = at;
  }
  const over = Math.max(0, last - x1);
  for (const [k, v] of pos) pos.set(k, v - over);
  return (
    <svg
      className="routeline"
      viewBox={`0 0 ${W} 86`}
      role="img"
      aria-label={`From ${props.start}, the picks end at ${sorted.map((e) => `${e.letter}, mile ${Math.round(e.miles)}`).join("; ")}`}
    >
      <line x1={x0} x2={x1} y1={y} y2={y} stroke="var(--line-hi)" strokeWidth="4" strokeLinecap="round" />
      <text x={x1} y={12} textAnchor="end" fill="var(--text-2)" fontSize="12">
        to {props.toward} →
      </text>
      {props.charges
        .filter((m) => m < max - 2)
        .map((m, i) => (
          <g key={i} transform={`translate(${x(m)} ${y - 24})`} color="var(--charge)">
            <path d="M1.5 -6 L-3 1 H0 L-1.5 6 L3 -1 H0 Z" fill="currentColor" />
            <line x1="0" x2="0" y1="9" y2="15" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 2" />
          </g>
        ))}
      <circle cx={x0} cy={y} r="8" fill="var(--bg-0)" stroke="var(--text-1)" strokeWidth="2" />
      <text x={x0 - 4} y={y + 30} textAnchor="start" fill="var(--text-2)" fontSize="13">
        {props.start}
      </text>
      {props.ends.map((e) => {
        const cx = pos.get(e.letter)!;
        return (
          <g key={e.letter}>
            <circle cx={cx} cy={y} r="13" fill={e.chosen ? "var(--text-1)" : "var(--bg-0)"} stroke={e.chosen ? "var(--text-1)" : color[e.tone]} strokeWidth="2" />
            <text x={cx} y={y + 5} textAnchor="middle" fontSize="13" fontWeight="600" fill={e.chosen ? "var(--accent-ink)" : color[e.tone]}>
              {e.label ?? e.letter}
            </text>
            <text x={cx} y={y + 30} textAnchor="middle" fill="var(--text-2)" fontSize="12" fontFamily="var(--font-mono)">
              {Math.round(e.miles)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
