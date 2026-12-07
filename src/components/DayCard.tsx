import { useMemo } from "react";
import {
  SHORT_PLACE,
  dayById,
  describeDelta,
  formatClock,
  formatDurationRange,
  formatHours,
  formatPercent,
  planTrip,
  withChoice,
  type ChoiceDayId,
  type DayId,
  type Letter,
  type PlanInput,
  type TripPlan,
} from "../engine";

const CHOICE_DAYS = new Set<DayId>(["WED", "THU", "MON", "TUE"]);
const LETTERS: Letter[] = ["A", "B", "C"];

export function DayCard({ input, plan, focus, onInput }: { input: PlanInput; plan: TripPlan; focus: DayId; onInput: (next: PlanInput) => void }) {
  const day = dayById(plan, focus);
  const choice = CHOICE_DAYS.has(focus) ? (focus as ChoiceDayId) : null;
  const options = useMemo(() => {
    if (!choice) return [];
    return LETTERS.map((letter) => {
      const selected = input.selections[choice] === letter;
      const alt = selected ? plan : planTrip(withChoice(input, choice, letter));
      return {
        letter,
        selected,
        day: dayById(alt, focus),
        delta: selected ? null : describeDelta(plan, alt, focus),
        placeholder: dayById(alt, focus).placeholder,
      };
    });
  }, [choice, focus, input, plan]);

  return (
    <section className="panel day-card" id="day-card" aria-labelledby="day-heading">
      <p className="eyebrow">{day.date}</p>
      <h2 id="day-heading">{day.weekday}</h2>
      <p className="route">
        {day.fromName}
        {day.viaName ? ` → ${day.viaName} → ` : " → "}
        {day.toName}
      </p>
      <label className="depart">
        <span>Leave at</span>
        <input
          type="time"
          value={input.departures[focus]}
          onChange={(event) =>
            onInput({ ...input, departures: { ...input.departures, [focus]: event.target.value } })
          }
        />
      </label>
      {day.pushedByRest && (
        <p className="callout warn">8 h rest moves the actual departure to {formatClock(day.departAbs)}.</p>
      )}
      {choice ? (
        <div className="options" role="group" aria-label={`${day.weekday} overnight`}>
          {options.map((option) => (
            <button
              key={option.letter}
              type="button"
              data-testid={`option-${option.letter}`}
              className={option.selected ? "option is-selected" : "option"}
              aria-pressed={option.selected}
              onClick={() => onInput(withChoice(input, choice, option.letter))}
            >
              <span className="option-letter">{option.letter}</span>
              <span className="option-place">{SHORT_PLACE[choice][option.letter]}</span>
              {option.placeholder && <span className="chip">Hotel TBD</span>}
              <span className="option-stat">{Math.round(option.day.miles)} mi</span>
              <span className="option-stat">{formatHours(option.day.driveHours.likely)} h</span>
              <span className="option-sub">in {formatClock(option.day.arriveAbs.likely)}</span>
              <span className="option-sub">{formatPercent(option.day.arrivalSoc)}</span>
              {option.delta ? <span className="delta">{option.delta}</span> : <span className="delta selected-tag">Selected</span>}
            </button>
          ))}
        </div>
      ) : (
        <p className="locked">
          Locked: <strong>{day.toName}</strong>. {Math.round(day.miles)} mi, {formatHours(day.driveHours.likely)} h likely (
          {formatDurationRange(day.driveMinutes)}).
        </p>
      )}
      {day.id === "THU" && (
        <p className="fine">
          Florence block is {Math.round(day.florenceBlockMinutes)} min. Charging there takes about{" "}
          {Math.round(day.florenceChargeMinutes)} min and happens inside the work stop.
        </p>
      )}
      {day.note && <p className="callout">{day.note}</p>}
    </section>
  );
}
