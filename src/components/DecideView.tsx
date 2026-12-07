import { useMemo } from "react";
import {
  SHORT_PLACE,
  dayById,
  dayTone,
  formatClock,
  formatPercent,
  planTrip,
  withChoice,
  type ChoiceDayId,
  type DayId,
  type Letter,
  type PlanInput,
  type TripPlan,
} from "../engine";
import { DecisionDeadlineSlot } from "../slots/conditions";
import {
  CHOICE_DAYS,
  breachLine,
  deadlineFallback,
  decisionDay,
  hmm,
  nextDriveDay,
  signedHmm,
  signedMiles,
} from "../ui/display";
import { Icon } from "../ui/icons";
import { StatusChip } from "./StatusChip";

const LETTERS: Letter[] = ["A", "B", "C"];

export function DecideView({
  input,
  plan,
  focus,
  pulse,
  onInput,
  onFocus,
  heading = "h1",
}: {
  input: PlanInput;
  plan: TripPlan;
  focus: DayId;
  pulse: ReadonlySet<string>;
  onInput: (next: PlanInput) => void;
  onFocus: (id: DayId) => void;
  heading?: "h1" | "h2";
}) {
  const choice = decisionDay(focus);
  const Title = heading;
  const tomorrowId = nextDriveDay(choice);
  const options = useMemo(() => {
    return LETTERS.map((letter) => {
      const selected = input.selections[choice] === letter;
      const alt = selected ? plan : planTrip(withChoice(input, choice, letter));
      const tonight = dayById(alt, choice);
      const tomorrow = tomorrowId ? dayById(alt, tomorrowId) : null;
      const baseTonight = dayById(plan, choice);
      const baseTomorrow = tomorrowId ? dayById(plan, tomorrowId) : null;
      return { letter, selected, alt, tonight, tomorrow, baseTonight, baseTomorrow };
    });
  }, [choice, input, plan, tomorrowId]);

  return (
    <section className="stack" id="panel-decide" role="tabpanel" aria-labelledby="tab-decide">
      <header>
        <Title className="screen-title">Decide</Title>
        <DecisionDeadlineSlot fallback={deadlineFallback(choice)} />
      </header>
      <div className="seg" role="group" aria-label="Which overnight">
        {CHOICE_DAYS.map((id) => (
          <button key={id} type="button" className={`choice-switch${choice === id ? " is-on" : ""}`} aria-pressed={choice === id} onClick={() => onFocus(id)}>
            {id === "WED" ? "Wed" : id === "THU" ? "Thu" : id === "MON" ? "Mon" : "Tue"}
          </button>
        ))}
      </div>
      <div className="stack" role="group" aria-label={`${choice} overnight choices`}>
        {options.map((option) => {
          const tomorrowTone = option.tomorrow ? dayTone(option.tomorrow) : null;
          const breach = option.tomorrow ? breachLine(option.tomorrow) : null;
          const over = Boolean(breach) || tomorrowTone === "fail";
          return (
            <button
              key={option.letter}
              type="button"
              className={`option-card${option.selected ? " is-on" : ""}${pulse.has(choice) || (tomorrowId && pulse.has(tomorrowId)) ? " is-rippling" : ""}`}
              data-testid={`option-${option.letter}`}
              aria-pressed={option.selected}
              onClick={() => onInput(withChoice(input, choice, option.letter))}
            >
              <span className="letter-row">
                <span className="letter">{option.letter}</span>
                <span>
                  <span className="place-name">{option.tonight.toName}</span>
                  <span className="place-town">{SHORT_PLACE[choice][option.letter]}{option.tonight.placeholder ? " · Hotel TBD" : ""}</span>
                </span>
                {option.selected && <span className="tag">SELECTED</span>}
              </span>
              <span className="fact">
                <span className="cap">Tonight</span>
                Drive {hmm(option.tonight.driveHours.likely)} · Arrive {formatClock(option.tonight.arriveAbs.likely)} ·{" "}
                <Icon name="battery" size={14} /> {formatPercent(option.tonight.arrivalSoc)} charge
              </span>
              {option.tomorrow && (
                <span className="fact">
                  <span className="cap">Tomorrow</span>
                  Drive {hmm(option.tomorrow.driveHours.likely)}{" "}
                  <StatusChip tone={over ? "fail" : dayTone(option.tomorrow)} />
                  {over && breach && <span className="delta"> {breach}</span>}
                </span>
              )}
              {!option.selected && (
                <span className="delta mono">
                  {signedMiles(option.tonight.miles - option.baseTonight.miles)} · {signedHmm(option.tonight.driveMinutes.likely - option.baseTonight.driveMinutes.likely)} tonight
                  {option.tomorrow && option.baseTomorrow
                    ? ` · ${signedHmm(option.tomorrow.driveMinutes.likely - option.baseTomorrow.driveMinutes.likely)} tomorrow`
                    : ""}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
