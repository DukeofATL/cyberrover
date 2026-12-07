import { DAY_ORDER, SHORT_PLACE, dayById, dayTone, formatClock, type DayId, type TripPlan } from "../engine";
import { hmm, solLabel, wholeMiles } from "../ui/display";
import { RoverMark } from "../ui/icons";
import { StatusChip } from "./StatusChip";

export function MissionView({
  plan,
  focus,
  pulse,
  onOpen,
}: {
  plan: TripPlan;
  focus: DayId;
  pulse: ReadonlySet<string>;
  onOpen: (id: DayId) => void;
}) {
  return (
    <section className="stack" id="panel-mission" role="tabpanel" aria-labelledby="tab-mission">
      <header>
        <div className="brand-row">
          <RoverMark />
          <h1 className="wordmark">CYBERROVER</h1>
        </div>
        <p className="mission-line">Deerfield Beach → Bethany CT · 6 drive days</p>
      </header>
      <div>
        <div className="strip-head">
          <p className="cap" id="days-label">Mission days</p>
          <details className="thresholds">
            <summary>Status guide</summary>
            <p>
              CLEAR is a likely drive under 8:00. WATCH is inside the last 0:30 before 8:30, or another caution.
              NO-GO is over 8:30 or a failed lock. Color repeats the word.
            </p>
          </details>
        </div>
        <div className="day-scroll" role="list" aria-labelledby="days-label">
          {DAY_ORDER.map((id) => {
            const day = dayById(plan, id);
            const tone = dayTone(day);
            return (
              <button
                key={id}
                type="button"
                className={`day-chip${focus === id ? " is-on" : ""}${pulse.has(id) ? " is-rippling" : ""}`}
                data-testid={`day-${id}`}
                onClick={() => onOpen(id)}
              >
                <span className="cap">{solLabel(id)}</span>
                <span className="mono hours">{hmm(day.driveHours.likely)}</span>
                <StatusChip tone={tone} />
              </button>
            );
          })}
        </div>
      </div>
      <DayGroup title="Outbound" ids={["WED", "THU", "FRI"]} plan={plan} onOpen={onOpen} />
      <DayGroup title="Return" ids={["MON", "TUE", "WEDR"]} plan={plan} onOpen={onOpen} />
      <p className="dim">Saved on this phone. Works offline.</p>
    </section>
  );
}

function DayGroup({
  title,
  ids,
  plan,
  onOpen,
}: {
  title: string;
  ids: DayId[];
  plan: TripPlan;
  onOpen: (id: DayId) => void;
}) {
  return (
    <div>
      <h2 className="cap section-label">{title}</h2>
      <div className="day-list">
        {ids.map((id) => {
          const day = dayById(plan, id);
          const town = day.optionLetter ? SHORT_PLACE[id as "WED" | "THU" | "MON" | "TUE"]?.[day.optionLetter] : null;
          return (
            <button key={id} type="button" className="day-row" onClick={() => onOpen(id)}>
              <strong>{day.weekday} {day.date.slice(5)}</strong>
              <StatusChip tone={dayTone(day)} />
              <span className="route">
                {day.fromName} to {town ?? day.toName}
              </span>
              <span className="metrics mono">
                <span>{hmm(day.driveHours.likely)}</span>
                <span>Arrive {formatClock(day.arriveAbs.likely)}</span>
                <span>{wholeMiles(day.miles)} mi</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
