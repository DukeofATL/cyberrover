import { useMemo } from "react";
import {
  LIMIT_HOURS,
  formatClock,
  formatHours,
  formatPercent,
  type DayId,
  type PlanInput,
  type TripOdds,
  type TripPlan,
} from "../engine";
import { useStopWeather } from "../conditions/hooks";
import type { LivePlanResult } from "../conditions/live";
import { decisionDeadlines } from "../conditions/decisions";
import { formatOffsetISO, tripInstant } from "../conditions/time";
import { scheduleFlags, scheduleTone, type DaySchedule, type ScheduleStop } from "../rover/schedule";
import { maybeNode } from "../conditions/graph";
import { placesFor, type Place } from "../rover/places";
import { gapWords, type TrackReading } from "../rover/tracking";
import { Glyph, RangeBar, SOL, Status } from "./parts";
import type { GpsState } from "./useDevice";

const JACKET_WORDS = { none: "No jacket", light: "Light layer", jacket: "Jacket", heavy: "Heavy coat" } as const;

export function Today(props: {
  plan: TripPlan;
  baseline: TripPlan;
  input: PlanInput;
  dayId: DayId;
  schedule: DaySchedule;
  odds: TripOdds;
  live: LivePlanResult | null;
  liveUpdatedAt: string | null;
  liveError: string | null;
  gps: GpsState & { start: () => void; stop: () => void };
  reading: TrackReading | null;
  onChecklist: () => void;
  onDrive: () => void;
}) {
  const { plan, baseline, input, dayId, schedule, odds, live, gps, reading } = props;
  const day = plan.days.find((d) => d.id === dayId)!;
  const base = baseline.days.find((d) => d.id === dayId)!;
  const tone = scheduleTone(schedule);
  const { flags: dayFlags, fieldMoved } = scheduleFlags(schedule);
  const dayOdds = odds.days[dayId];

  const deadlines = useMemo(() => {
    const report = live?.decisions ?? decisionDeadlines(input, plan);
    return {
      deadlines: report.deadlines.filter((d) => d.dayId === dayId),
      late: report.lateArrivals.filter((l) => l.dayId === dayId),
    };
  }, [live, input, plan, dayId]);

  const compare = live?.routeCompare.find((row) => row.dayId === dayId) ?? null;

  const weatherStops = useMemo(
    () =>
      schedule.stops
        .filter((stop) => stop.point && stop.kind !== "depart")
        .map((stop) => ({
          id: stop.id,
          name: stop.name,
          lat: stop.point!.lat,
          lon: stop.point!.lon,
          eta: formatOffsetISO(tripInstant(stop.arriveAbs)),
        })),
    [schedule],
  );
  const adultWx = useStopWeather(weatherStops);
  const babyWx = useStopWeather(weatherStops, { baby: true });
  const wxById = new Map((adultWx.data?.stops ?? []).map((s) => [s.id, s]));
  const babyById = new Map((babyWx.data?.stops ?? []).map((s) => [s.id, s]));

  const min = day.arriveAbs.best - 30;
  const max = day.arriveAbs.worst + 30;
  const planShift = Math.abs(base.arriveAbs.likely - day.arriveAbs.likely) > 1 ? base.arriveAbs.likely : undefined;
  const nextDeadline = deadlines.deadlines.slice().sort((a, b) => a.atAbs - b.atAbs)[0];

  return (
    <div className="screen">
      <section className="panel hero" aria-label="Today">
        <div className="row">
          <span className="label">
            {SOL[dayId]} · {day.weekday.slice(0, 3)} {day.date.slice(8)} Dec
          </span>
          <Status tone={tone} />
        </div>
        <div className="route-line">
          <b>{day.fromName.replace(/^Home \(|\)$/g, "")}</b> → <b>{day.toName}</b>
          {day.viaName ? ` via ${day.viaName.replace(/\s*\(live work stop\)/, "")}` : ""}
          {dayId === "FRI" || dayId === "MON" ? (input.route === "BYPASS" ? " · Tappan Zee" : " · I-95 Bronx") : ""}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <div>
            <div className="label">Arrive</div>
            <div className="big">{formatClock(reading?.onRoute ? reading.projectedArriveAbs : day.arriveAbs.likely)}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="label">Leave</div>
            <div className="mid">{formatClock(day.departAbs)}</div>
            {day.pushedByRest && <div className="note warn-text">Held for 8 hours of rest</div>}
          </div>
        </div>
        <RangeBar
          min={min}
          max={max}
          best={day.arriveAbs.best}
          worst={day.arriveAbs.worst}
          likely={day.arriveAbs.likely}
          plan={planShift}
          left={`best ${formatClock(day.arriveAbs.best)}`}
          right={`worst ${formatClock(day.arriveAbs.worst)}`}
        />
        <div className="tele">
          <div>
            <div className={`v ${day.driveHours.likely > LIMIT_HOURS ? "st-fail" : day.driveHours.likely >= 8 ? "st-warn" : ""}`}>
              {formatHours(day.driveHours.likely)}h
            </div>
            <div className="k">DRIVE / 8.5</div>
          </div>
          <div>
            <div className="v">{Math.round(dayOdds.underLimit * 100)}%</div>
            <div className="k">UNDER 8.5</div>
          </div>
          <div>
            <div className="v">
              {day.chargeStopCount} · {Math.round(day.enrouteChargeMinutes + day.florenceChargeMinutes)}m
            </div>
            <div className="k">CHARGE</div>
          </div>
          <div>
            <div className={`v ${day.minSoc < 0.2 ? "st-warn" : ""}`}>{formatPercent(day.minSoc)}</div>
            <div className="k">LOW SOC</div>
          </div>
        </div>
        {dayId === "THU" && day.workArrive && day.workArrive.windowStart != null && (
          <div className="sub" style={{ marginTop: 10 }}>
            LIVE {formatClock(day.workArrive.windowStart)} to {formatClock(day.workArrive.windowEnd ?? day.workArrive.windowStart)} at
            Florence. You arrive about {formatClock(day.workArrive.abs)} and make the start in{" "}
            {Math.round((odds.days.THU.byLive ?? 0) * 100)}% of runs.
          </div>
        )}
        {dayId === "FRI" && odds.days.FRI.bySoftLock != null && (
          <div className="sub" style={{ marginTop: 10 }}>
            Bethany by 5:00 PM in {Math.round(odds.days.FRI.bySoftLock * 100)}% of runs, by 7:00 PM in{" "}
            {Math.round((odds.days.FRI.byHardLock ?? 0) * 100)}%.
          </div>
        )}
        <div className="btn-row">
          <button className="btn solid" onClick={props.onChecklist}>
            Pre-departure check
          </button>
          <button className="btn" onClick={props.onDrive}>
            Drive mode
          </button>
        </div>
      </section>

      <section className="panel" aria-label="Plan against actual">
        <div className="row">
          <span className="label">Plan vs actual</span>
          {gps.on && <span className="st-word st-ok">● GPS</span>}
        </div>
        {!gps.on && (
          <>
            <p className="sub">
              Compares the phone's position and clock with today's plan, offline. Turn it on when you pull out; Drive
              mode keeps the screen awake so it keeps reading.
            </p>
            <button className="btn" onClick={gps.start}>
              Start tracking
            </button>
          </>
        )}
        {gps.on && !reading && <p className="sub">Waiting for a location fix…</p>}
        {gps.error && <p className="sub warn-text">{gps.error}</p>}
        {reading && !reading.onRoute && (
          <p className="sub">
            You're {Math.round(reading.offRouteMiles)} mi from {SOL[dayId]}'s route, so there's no gap to read yet.
          </p>
        )}
        {reading && reading.onRoute && (
          <>
            <div className="row" style={{ marginTop: 6 }}>
              <div className="mid">{gapWords(reading.gapMinutes)}</div>
              <div className="sub mono">
                mi {Math.round(reading.mile)} / {Math.round(day.miles)}
              </div>
            </div>
            <div className="gap" style={{ marginTop: 8 }}>
              <div className="meter">
                <i style={{ width: `${Math.round(reading.fraction * 100)}%` }} />
              </div>
            </div>
            <p className="sub">
              Plan had you here at {formatClock(reading.plannedAbs)}. Arrival moves to{" "}
              <b>{formatClock(reading.projectedArriveAbs)}</b>.
            </p>
          </>
        )}
        {gps.on && (
          <button className="btn ghost" onClick={gps.stop}>
            Stop tracking
          </button>
        )}
      </section>

      {(deadlines.deadlines.length > 0 || deadlines.late.length > 0 || compare) && (
        <section className="panel" aria-label="Decisions">
          <span className="label">Decisions</span>
          {nextDeadline && (
            <p className="sub" style={{ marginTop: 6 }}>
              <span className="chip warn">
                <Glyph tone="warn" size={10} /> Decide by {nextDeadline.clock} at {nextDeadline.name.replace(/^Hampton Inn |^Tru by Hilton |^Home2 Suites /, "")}
              </span>
            </p>
          )}
          {deadlines.deadlines.map((d) => (
            <p className="sub" key={`${d.letter}-${d.atAbs}`}>
              <b>
                {d.letter} · {d.name}
              </b>
              : {d.reason}
            </p>
          ))}
          {deadlines.late.map((l) => (
            <p className="sub warn-text" key={l.place}>
              {l.message}
            </p>
          ))}
          {compare && compare.bypassSavesMinutes != null && (
            <p className="sub">
              <span className={`chip ${compare.bypassSavesMinutes >= 0 ? "go" : "warn"}`}>
                {compare.bypassSavesMinutes >= 0
                  ? `Tappan Zee saves ${Math.round(compare.bypassSavesMinutes)} min over the Bronx`
                  : `I-95 through the Bronx is ${Math.round(-compare.bypassSavesMinutes)} min faster right now`}
              </span>
            </p>
          )}
        </section>
      )}

      <section className="panel" aria-label="Stops">
        <div className="row">
          <span className="label">Stops and family</span>
          <span className="note">
            {wxById.size > 0 ? "Forecast loaded" : adultWx.data || adultWx.error ? "No forecast yet" : "Forecast loading"}
          </span>
        </div>
        <ol className="timeline" style={{ marginTop: 10 }}>
          {schedule.stops.map((stop) => {
            const wx = wxById.get(stop.id);
            const baby = babyById.get(stop.id);
            return (
              <li key={stop.id} className={`tl ${stop.kind}`}>
                <div className="time">{formatClock(stop.arriveAbs)}</div>
                <div className="rail">
                  <span className="node" />
                </div>
                <div>
                  <div className="what">{stop.name}</div>
                  <div className="meta">
                    {stop.kind === "depart"
                      ? "Depart"
                      : stop.kind === "arrive"
                        ? `Arrive · mi ${Math.round(stop.mile)}`
                        : `mi ${Math.round(stop.mile)} · ${Math.round(stop.minutes)} min${stop.kind === "work" ? " · LIVE work block" : ""}${stop.food ? " · food" : ""}${stop.field ? " · field" : ""}`}
                    {wx ? ` · ${Math.round(wx.tempF)}°F ${wx.condition}` : ""}
                  </div>
                  {wx && (
                    <div className="meta">
                      {JACKET_WORDS[wx.jacketLevel]} for adults · {baby ? JACKET_WORDS[baby.jacketLevel] : "one more layer"} for Brody
                      {wx.rainGear ? " · rain gear" : ""}
                    </div>
                  )}
                  <StopKit stop={stop} />
                  {stop.tasks.length > 0 && (
                    <ul className="tasks">
                      {stop.tasks.map((task, i) => (
                        <li key={i} className={task.alert ? "alert" : ""}>
                          <span className="who">{task.who.toUpperCase()}</span>
                          <span>{task.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="panel" aria-label="Flags">
        <span className="label">Flags</span>
        {dayFlags.length === 0 && <p className="empty">Nothing flagged on {day.weekday}.</p>}
        {fieldMoved && day.flags.some((flag) => flag.ruleId === "DAYLIGHT_FIELDS") && (
          <p className="note">
            The midday field would fall after dark, so Nash's throw moves to {fieldMoved.name.replace(/ \(.*\)$/, "")} at{" "}
            {formatClock(fieldMoved.arriveAbs)} while it's light.
          </p>
        )}
        {dayFlags.map((flag) => (
          <div className="flag" key={flag.id}>
            <Glyph tone={flag.severity === "fail" ? "fail" : flag.severity === "warn" ? "warn" : "ok"} />
            <div>
              <div className="t">{flag.title}</div>
              <div className="c">{flag.consequence}</div>
            </div>
          </div>
        ))}
        {day.note && <p className="note">{day.note}</p>}
      </section>
    </div>
  );
}

function placeLine(place: Place): string {
  const bits = [place.name];
  if (place.minutes != null) bits.push(`${place.minutes} min`);
  if (place.hours) bits.push(place.hours);
  if (place.dish) bits.push(place.dish);
  if (place.verified === false) bits.push("unverified");
  if (place.note) bits.push(place.note);
  return bits.join(" · ");
}

/** Lodging, food, walk and throw, coffee and charging for one stop. */
function StopKit({ stop }: { stop: ScheduleStop }) {
  const node = maybeNode(stop.nodeId);
  const places = placesFor(stop.nodeId);
  const rows: { k: string; v: string; muted?: boolean }[] = [];
  const isHotel = node?.type === "hotel";
  if (stop.kind === "arrive" && isHotel && node?.notes) rows.push({ k: "LODGING", v: node.notes.replace(/ Verified on hilton\.com.*$/, "") });
  if (stop.kind === "charge" || stop.kind === "work") {
    const kw = node?.kw ? ` · ${node.kw} kW peak${node.stalls ? `, ${node.stalls} stalls` : ""}` : "";
    rows.push({ k: "CHARGE", v: `${stop.name}${kw} · about ${Math.round(stop.minutes)} min parked` });
  }
  const food = stop.kind === "depart" ? undefined : places.food?.[0];
  if (food) {
    const lead = stop.food ? "Planned food run: " : "";
    rows.push({ k: "FOOD", v: lead + placeLine(food) + (places.food?.[1] ? ` (backup: ${places.food[1].name})` : "") });
  } else if (stop.food) {
    rows.push({ k: "FOOD", v: "Takeout pick not checked yet", muted: true });
  }
  const coffee = stop.kind === "arrive" ? undefined : places.coffee?.[0];
  if (coffee) rows.push({ k: "COFFEE", v: placeLine(coffee) + (places.coffee?.[1] ? ` (backup: ${places.coffee[1].name})` : "") });
  if (stop.field) {
    const fields = places.field ?? [];
    rows.push(
      fields.length > 0
        ? { k: "THROW", v: placeLine(fields[0]) + (fields[1] ? ` (backup: ${fields[1].name})` : "") }
        : { k: "THROW", v: "Open field not checked yet near this stop", muted: true },
    );
  }
  if (rows.length === 0) return null;
  return (
    <ul className="tasks kit">
      {rows.map((row) => (
        <li key={row.k} className={row.muted ? "muted" : ""}>
          <span className="who">{row.k}</span>
          <span>{row.v}</span>
        </li>
      ))}
    </ul>
  );
}
