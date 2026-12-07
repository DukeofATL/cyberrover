import { useMemo } from "react";
import {
  SHORT_PLACE,
  dayById,
  formatClock,
  formatHours,
  optionOdds,
  planTrip,
  withChoice,
  type ChoiceDayId,
  type DayId,
  type Letter,
  type PlanInput,
  type TripPlan,
} from "../engine";
import { Glyph, SOL } from "./parts";

const DAYS: { id: ChoiceDayId; title: string; scored: DayId[] }[] = [
  { id: "WED", title: "Wednesday night", scored: ["WED", "THU", "FRI"] },
  { id: "THU", title: "Thursday night", scored: ["THU", "FRI"] },
  { id: "MON", title: "Monday night", scored: ["MON", "TUE"] },
  { id: "TUE", title: "Tuesday night", scored: ["TUE", "WEDR"] },
];

export function Options(props: { input: PlanInput; plan: TripPlan; onPick: (day: ChoiceDayId, letter: Letter) => void }) {
  const { input, plan } = props;
  const odds = useMemo(() => {
    const out = {} as Record<ChoiceDayId, ReturnType<typeof optionOdds>>;
    for (const day of DAYS) out[day.id] = optionOdds(input, day.id, 300);
    return out;
  }, [input]);

  return (
    <div className="screen">
      <details className="manual" style={{ margin: "0 2px" }}>
        <summary>How HOLDS works</summary>
        <p className="note">
          Share of 300 simulated runs, with drive times drawn from each day's best-to-worst window, where every affected
          day stays under 8.5 hours of driving and Bethany comes in before 7:00 PM. Bars show each affected day's drive
          against the 8.5-hour line. Today's "holds" covers that one day alone, so it can read higher.
        </p>
      </details>
      <p className="note" style={{ margin: "0 2px" }}>
        Times here use typical traffic and charging only. Today adds live traffic and Nash's throw, so it can differ by a few minutes.
      </p>
      {DAYS.map((d) => (
        <section className="panel opt-day" key={d.id} aria-label={d.title}>
          <div className="row">
            <span className="label">
              {SOL[d.id]} · {d.title}
            </span>
          </div>
          {(["A", "B", "C"] as const).map((letter) => {
            const altInput = withChoice(input, d.id, letter);
            const alt = planTrip(altInput);
            const day = dayById(alt, d.id);
            const selected = input.selections[d.id] === letter;
            const run = odds[d.id][letter];
            const holds = d.scored.reduce((p, id) => Math.min(p, run.days[id].underLimit), 1);
            const fri = run.days.FRI.byHardLock ?? 1;
            const pct = Math.round((d.scored.includes("FRI") ? Math.min(holds, run.northbound, fri) : holds) * 100);
            const tone = pct >= 70 ? "ok" : pct >= 40 ? "warn" : "fail";
            return (
              <button key={letter} className={`opt ${selected ? "sel" : ""}`} onClick={() => props.onPick(d.id, letter)}>
                <div className="letter">{letter}</div>
                <div>
                  <div className="name">
                    {SHORT_PLACE[d.id][letter]}
                    {day.placeholder ? " · hotel TBD" : ""}
                  </div>
                  <div className="facts">
                    {Math.round(day.miles)} mi · {formatHours(day.driveHours.likely)}h · arrive {formatClock(day.arriveAbs.likely)}
                  </div>
                  <div className="daybars">
                    {d.scored.map((id) => {
                      const sd = dayById(alt, id);
                      const h = sd.driveHours.likely;
                      return (
                        <div className="daybar" key={id}>
                          <span className="mono">{sd.weekday.slice(0, 3)}</span>
                          <span className="track">
                            <i className={h > 8.5 ? "over" : h >= 8 ? "near" : ""} style={{ width: `${Math.min(100, (h / 10) * 100)}%` }} />
                            <b style={{ left: "85%" }} />
                          </span>
                          <span className="mono">{formatHours(h)}h</span>
                        </div>
                      );
                    })}
                  </div>
                  {selected && <div className="delta">CURRENT PICK</div>}
                </div>
                <div className="odds">
                  <div className={`pct st-${tone}`}>
                    <Glyph tone={tone} size={10} /> {pct}%
                  </div>
                  <div className="cap">HOLDS</div>
                </div>
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
