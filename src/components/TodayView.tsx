import { useState } from "react";
import { dayById, dayTone, formatClock, formatDuration, formatPercent, type DayId, type PlanInput, type TripPlan } from "../engine";
import { TimelineAlertsSlot, TrafficDelaySlot, WeatherBandsSlot } from "../slots/conditions";
import {
  alertAction,
  alertDetail,
  buildTimeline,
  energyKwh,
  hmm,
  limitLine,
  shiftClock,
  wholeMiles,
} from "../ui/display";
import { Icon, nodeIcon } from "../ui/icons";
import { StatusChip } from "./StatusChip";

export function TodayView({
  input,
  plan,
  focus,
  pulse,
  onInput,
  heading = "h1",
}: {
  input: PlanInput;
  plan: TripPlan;
  focus: DayId;
  pulse: ReadonlySet<string>;
  onInput: (next: PlanInput) => void;
  heading?: "h1" | "h2";
}) {
  const day = dayById(plan, focus);
  const tone = dayTone(day);
  const Title = heading;
  const drivePct = Math.max(0, Math.min(100, (day.driveHours.likely / 12) * 100));
  const nodes = buildTimeline(day, input.scenario);
  const chargeMin = day.enrouteChargeMinutes + day.florenceChargeMinutes;
  return (
    <section className="stack" id="panel-today" role="tabpanel" aria-labelledby="tab-today">
      <header className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <p className="cap">{day.date}</p>
          <Title className="screen-title">{day.weekday}</Title>
        </div>
        <StatusChip tone={tone} />
      </header>
      <div className={`heroes${pulse.has(focus) ? " is-rippling" : ""}`}>
        <article className={`hero ${tone}${pulse.has(focus) ? " is-rippling" : ""}`}>
          <p className="cap">Drive</p>
          <p className="hero-num">{hmm(day.driveHours.likely)}</p>
          <p className="dim mono">
            {formatDuration(day.driveMinutes.best)}–{formatDuration(day.driveMinutes.worst)}
          </p>
        </article>
        <article className="hero">
          <p className="cap">Arrive</p>
          <p className="hero-num">{formatClock(day.arriveAbs.likely)}</p>
          <p className="dim">
            <Icon name="battery" size={16} /> Arrive {formatPercent(day.arrivalSoc)} charge
          </p>
        </article>
        <article className={`hero ${tone}`}>
          <p className="cap">Limit</p>
          <p className="hero-num">{limitLine(day).split(" ")[0]}</p>
          <p className="dim">{limitLine(day).split(" ").slice(1).join(" ")}</p>
          <div className="gauge" role="img" aria-label={`${hmm(day.driveHours.likely)} drive, ${limitLine(day)}`}>
            <span className="gauge-fill" style={{ width: `${drivePct}%` }} />
            <span className="gauge-tick" style={{ left: `${(8.5 / 12) * 100}%` }} />
          </div>
        </article>
      </div>
      <div>
        <p className="cap">Leave at</p>
        <div className="stepper">
          <button
            type="button"
            className="step-btn"
            aria-label="Leave 15 minutes earlier"
            onClick={() =>
              onInput({ ...input, departures: { ...input.departures, [focus]: shiftClock(input.departures[focus], -15) } })
            }
          >
            <Icon name="minus" size={24} />
          </button>
          <div className="step-read">
            <strong>{formatClock(day.departAbs)}</strong>
            <span className="dim">{day.pushedByRest ? "Moved later for 8:00 of rest" : "Eastern"}</span>
          </div>
          <button
            type="button"
            className="step-btn"
            aria-label="Leave 15 minutes later"
            onClick={() =>
              onInput({ ...input, departures: { ...input.departures, [focus]: shiftClock(input.departures[focus], 15) } })
            }
          >
            <Icon name="plus" size={24} />
          </button>
        </div>
      </div>
      <div>
        <p className="cap">Stops</p>
        <TrafficDelaySlot />
        <ol className="timeline">
          {nodes.map((node) => (
            <li key={node.key} className={`t-node${node.night ? " is-night" : ""}`}>
              <span className="t-icon">{nodeIcon(node.kind, node.work)}</span>
              <div className="t-card">
                <p className="t-name">
                  {node.name} {node.work && <span className="tag">WORK</span>}
                </p>
                <p className="t-meta">
                  <span className="mono">{node.kind === "origin" ? "Leave" : "Arrive"} {formatClock(node.time)}</span>
                  {node.socIn != null && node.socOut != null && (
                    <span>
                      <Icon name="battery" size={14} /> {formatPercent(node.socIn)} to {formatPercent(node.socOut)}
                    </span>
                  )}
                  {node.socIn != null && node.socOut == null && (
                    <span>
                      <Icon name="battery" size={14} /> Arrive {formatPercent(node.socIn)} charge
                    </span>
                  )}
                  {node.durationMin != null && node.durationMin > 0 && <span>{formatDuration(node.durationMin)} charge</span>}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <WeatherBandsSlot />
        <TimelineAlertsSlot />
        {day.stops.length !== day.chargeStopCount && (
          <p className="dim">The sheet counts {day.chargeStopCount} stops. This sketch names {day.stops.length}.</p>
        )}
      </div>
      <AlertStack dayId={focus} plan={plan} />
      <div className="telemetry">
        <div className="tele">
          <span className="cap">Sunset</span>
          <strong className="mono">{formatClock(day.sunset)}</strong>
        </div>
        <div className="tele">
          <span className="cap">Charge stops</span>
          <strong>{day.chargeStopCount}</strong>
        </div>
        <div className="tele">
          <span className="cap">Charge time</span>
          <strong className="mono">{formatDuration(chargeMin)}</strong>
        </div>
        <div className="tele">
          <span className="cap">Energy</span>
          <strong>{Math.round(energyKwh(day.miles, input.scenario))} kWh</strong>
        </div>
        <div className="tele">
          <span className="cap">Assumption</span>
          <strong>{input.scenario === "COLD" ? "Cold · 2.0 mi/kWh" : "Baseline · 2.3 mi/kWh"}</strong>
        </div>
        <div className="tele">
          <span className="cap">Miles</span>
          <strong>{wholeMiles(day.miles)} mi</strong>
        </div>
      </div>
    </section>
  );
}

function AlertStack({ dayId, plan }: { dayId: DayId; plan: TripPlan }) {
  const day = dayById(plan, dayId);
  const [open, setOpen] = useState<string | null>(null);
  const notes = [
    day.note
      ? {
          id: `${dayId}-note`,
          severity: "info" as const,
          action: day.id === "FRI" ? "I-287 is a live bypass" : "Tuesday ends at a hotel",
          detail: day.note,
          icon: day.id === "FRI" ? "info" : "bed",
        }
      : null,
    ...day.flags.map((flag) => ({
      id: flag.id,
      severity: flag.severity,
      action: alertAction(flag.ruleId, flag.title),
      detail: alertDetail(day, flag.ruleId),
      icon: flag.ruleId === "DAYLIGHT_FIELDS" ? "paw" : flag.ruleId === "SOC_FLOOR" ? "battery" : "alert",
    })),
  ].filter((item): item is NonNullable<typeof item> => item != null);

  if (notes.length === 0) return null;
  return (
    <div className="alerts">
      <p className="cap">Alerts</p>
      {notes.map((note) => (
        <article key={note.id} className={`alert ${note.severity}`}>
          <header>
            <span className="sev">
              <Icon name={note.icon as "paw"} size={20} />
            </span>
            <div>
              <h3>{note.action}</h3>
              <button type="button" className="alert-toggle" aria-expanded={open === note.id} onClick={() => setOpen(open === note.id ? null : note.id)}>
                {open === note.id ? "Hide detail" : "Show detail"}
              </button>
              {open === note.id && <p>{note.detail}</p>}
            </div>
          </header>
        </article>
      ))}
    </div>
  );
}
