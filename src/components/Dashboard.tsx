import { DAY_ORDER, LIMIT_HOURS, dayTone, formatClock, formatClockRange, formatDurationRange, formatHours, formatPercent, type DayId, type DayPlan, type TripPlan } from "../engine";

function HoursBar({ day }: { day: DayPlan }) {
  const scale = 12;
  const left = (value: number) => `${Math.max(0, Math.min(100, (value / scale) * 100))}%`;
  const tone = dayTone(day);
  return (
    <div className="bar" aria-hidden="true">
      <span className="bar-span" style={{ left: left(day.driveHours.best), width: `calc(${left(day.driveHours.worst)} - ${left(day.driveHours.best)})` }} />
      <span className="bar-limit" style={{ left: left(LIMIT_HOURS) }} />
      <span className={`bar-likely tone-${tone}`} style={{ left: left(day.driveHours.likely) }} />
    </div>
  );
}

export function Dashboard({ plan, onJump }: { plan: TripPlan; onJump: (id: DayId) => void }) {
  return (
    <section className="panel" id="dashboard" aria-labelledby="impact-heading">
      <h2 id="impact-heading">Impact</h2>
      <p className="fine">
        Northbound {plan.northboundStatus}. Return {plan.returnStatus}. The bar runs 0–12 h. The gold mark is 8.5 h.
        The band is best to worst drive time.
      </p>
      {DAY_ORDER.map((id) => {
        const day = plan.days.find((item) => item.id === id)!;
        const tone = dayTone(day);
        const slack = LIMIT_HOURS - day.driveHours.likely;
        const slackText = slack >= 0 ? `${formatHours(slack)} h under 8.5` : `${formatHours(-slack)} h over 8.5`;
        return (
          <article key={id} className={`impact tone-${tone}`} id={`impact-${id}`}>
            <header>
              <h3>{day.shortLabel}</h3>
              <span className={`pill tone-${tone}`}>{tone === "ok" ? "Clear" : tone === "warn" ? "Watch" : "Over"}</span>
            </header>
            <p className="impact-line">
              <span>Leave</span>
              <strong>
                {formatClock(day.departAbs)}
                {day.pushedByRest ? " · rest pushed this later" : ""}
              </strong>
            </p>
            <p className="impact-line">
              <span>Drive</span>
              <strong>{formatDurationRange(day.driveMinutes)}</strong>
            </p>
            <p className="impact-line">
              <span>Vs 8.5</span>
              <strong>
                {formatHours(day.driveHours.likely)} h likely · {slackText}
              </strong>
            </p>
            <HoursBar day={day} />
            <p className="range-readout">
              best {formatHours(day.driveHours.best)} / likely {formatHours(day.driveHours.likely)} / worst{" "}
              {formatHours(day.driveHours.worst)} h
            </p>
            <p className="impact-line">
              <span>Arrive</span>
              <strong data-testid={`arrival-${id}`}>
                {formatClockRange(day.arriveAbs)}
              </strong>
            </p>
            <p className="impact-line">
              <span>Charge</span>
              <strong>
                {day.chargeStopCount} {day.chargeStopCount === 1 ? "stop" : "stops"} · {Math.round(day.enrouteChargeMinutes)} min on the road · {formatPercent(day.arrivalSoc)} at the stop
              </strong>
            </p>
            {day.stops.length > 0 && (
              <ul className="stops">
                {day.stops.map((stop, index) => (
                  <li key={`${stop.legId}-${stop.name}-${index}`}>{stop.name}</li>
                ))}
              </ul>
            )}
            {day.stops.length !== day.chargeStopCount && (
              <p className="fine">
                Stress-test stop count is {day.chargeStopCount}. The route sketch lists {day.stops.length} named sites.
              </p>
            )}
            <p className="fine">
              Sunset {formatClock(day.sunset)}
              {day.restHoursBefore != null ? ` · ${day.restHoursBefore.toFixed(1)} h rest before this departure` : ""}
            </p>
            {day.flags.length === 0 ? (
              <p className="fine">No flags.</p>
            ) : (
              <ul className="flags">
                {day.flags.map((flag) => (
                  <li key={flag.id}>
                    <button type="button" data-severity={flag.severity} data-day={flag.dayId} onClick={() => onJump(flag.dayId)}>
                      <strong>{flag.title}</strong>
                      <span>{flag.consequence}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </section>
  );
}
