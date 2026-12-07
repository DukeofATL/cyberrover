import { DAY_ORDER, dayById, dayTone, formatHours, type DayId, type TripPlan } from "../engine";

const TONE_LABEL = { ok: "Clear", warn: "Watch", fail: "Over" };

export function TripStrip({
  plan,
  focus,
  onFocus,
}: {
  plan: TripPlan;
  focus: DayId;
  onFocus: (id: DayId) => void;
}) {
  return (
    <div className="strip-wrap" id="trip-strip">
      <div className="strip" role="tablist" aria-label="Trip days">
        {DAY_ORDER.map((id) => {
          const day = dayById(plan, id);
          const tone = dayTone(day);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={focus === id}
              data-testid={`strip-${id}`}
              className={`strip-day tone-${tone}${focus === id ? " is-focus" : ""}`}
              onClick={() => onFocus(id)}
            >
              <span className="strip-date">{day.shortLabel}</span>
              <span className={`strip-dot tone-${tone}`} aria-hidden="true" />
              <span className="strip-hours">{formatHours(day.driveHours.likely)} h</span>
              <span className="sr-only">{TONE_LABEL[tone]}</span>
            </button>
          );
        })}
      </div>
      <p className="legend">Green clears the likely drive. Yellow is a watch. Red is over 8.5 h or a failed Friday lock.</p>
    </div>
  );
}
