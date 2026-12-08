import { useEffect, useMemo, useState } from "react";
import { useTruck } from "../truck/useTruck";
import { familyLink, postEta } from "../truck/client";
import { agoWords, chargeAhead, freshReading, truckLine } from "../truck/charge";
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
import { mergeBands } from "../conditions/corridor";
import { chainsForPlan, legId, maybeNode } from "../conditions/graph";
import { formatOffsetISO, tripAbs, tripInstant } from "../conditions/time";
import { scheduleFlags, scheduleTone, type DaySchedule, type ScheduleStop } from "../rover/schedule";
import { gapWords, workRisk, type TrackReading } from "../rover/tracking";
import { BREAK_MIN } from "../rover/breaks";
import { deadlineText } from "../rover/deadlines";
import { pickOpen, placesFor, type OpenState, type Place } from "../rover/places";
import { mapsUrl, shareText, spotText, type Spot } from "./links";
import { Glyph, RangeBar, SOL, Status, StopIcon, type Tone } from "./parts";
import type { GpsState } from "./useDevice";

const JACKET_WORDS = { none: "No jacket", light: "Light layer", jacket: "Jacket", heavy: "Heavy coat" } as const;
const SEVERITY_TONE: Record<string, Tone> = { none: "ok", minor: "ok", moderate: "warn", severe: "fail" };

export function cleanName(name: string): string {
  const home = /^Home \((.*)\)$/.exec(name);
  return (home ? home[1] : name).replace(/\s*\(live work stop\)/, "").replace(/ – .*$/, "");
}

export function Today(props: {
  plan: TripPlan;
  baseline: TripPlan;
  input: PlanInput;
  dayId: DayId;
  schedule: DaySchedule;
  odds: TripOdds;
  live: LivePlanResult | null;
  manualEta: Record<string, number>;
  setManualEta: (legId: string, minutes: number | null) => void;
  gps: GpsState & { start: () => void; stop: () => void };
  /** Where the position comes from: the phone, or the truck when the phone has none. */
  fixSource: "gps" | "truck" | null;
  reading: TrackReading | null;
  /** The day tracking is reading, when it isn't this one. */
  trackingOther: DayId | null;
  nowAbs: number;
  onChecklist: () => void;
  onDrive: () => void;
}) {
  const { plan, baseline, input, dayId, schedule, odds, live, gps, reading } = props;
  const day = plan.days.find((d) => d.id === dayId)!;
  const base = baseline.days.find((d) => d.id === dayId)!;
  const tone = scheduleTone(schedule);
  const { flags: dayFlags, fieldMoved } = scheduleFlags(schedule);
  const dayOdds = odds.days[dayId];
  const last = schedule.stops[schedule.stops.length - 1];
  const tracked = reading?.onRoute ? reading : null;
  const arrive = tracked ? tracked.projectedArriveAbs : last.arriveAbs;
  const shift = arrive - last.arriveAbs;
  const offRoute = gps.on && reading != null && !reading.onRoute;
  const risk = dayId === "THU" && !offRoute ? workRisk(schedule, reading) : null;
  const rawShift = tracked ? tracked.rawGapMinutes : 0;
  const workStop = schedule.stops.find((stop) => stop.kind === "work");
  const beforeWork = tracked != null && workStop != null && tracked.mile < workStop.mile;
  const span = (minutes: number) => {
    const m = Math.round(Math.abs(minutes));
    return m >= 90 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m} min`;
  };

  // Decisions: only deadlines Kat can still act on, at least 15 minutes before arrival.
  const decisions = useMemo(() => {
    const report = live?.decisions ?? decisionDeadlines(input, plan);
    return {
      deadlines: report.deadlines
        .filter((d) => d.dayId === dayId && d.atAbs <= day.arriveAbs.likely - 15)
        .flatMap((d) => {
          const text = deadlineText(d, input.selections[d.dayId]);
          return text ? [{ ...d, text }] : [];
        }),
      late: report.lateArrivals.filter((l) => l.dayId === dayId),
    };
  }, [live, input, plan, dayId, day.arriveAbs.likely]);
  const compare = live?.routeCompare.find((row) => row.dayId === dayId) ?? null;

  // Road weather for this day's legs, and alerts that overlap the day.
  const chain = chainsForPlan(input)[dayId];
  const dayLegIds = chain.slice(0, -1).map((from, i) => legId(from, chain[i + 1]));
  const legKey = dayLegIds.join();
  const bands = useMemo(
    () => mergeBands((live?.corridor?.samples ?? []).filter((sample) => dayLegIds.includes(sample.legId))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, legKey],
  );
  const dayStart = tripInstant(day.departAbs).getTime();
  const dayEnd = tripInstant(day.arriveAbs.worst).getTime();
  const alerts = (live?.corridor?.alerts ?? []).filter((alert) => {
    // Saved data from before the fetch-time filter can still hold NWS test messages.
    if (alert.event === "Test Message") return false;
    const onset = alert.onset ? Date.parse(alert.onset) : -Infinity;
    const ends = alert.ends ? Date.parse(alert.ends) : Infinity;
    return onset <= dayEnd && ends >= dayStart;
  });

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

  // The next stop opens by itself; the rest stay one line until tapped.
  const nextId =
    schedule.stops.find((stop) => stop.kind !== "depart" && (tracked ? stop.mile > tracked.mile + 0.5 : stop.arriveAbs >= props.nowAbs))?.id ??
    schedule.stops[1]?.id;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => open[id] ?? id === nextId;

  const firstMove = schedule.stops[0];
  const throwAtHome = firstMove.field && firstMove.minutes > 0;

  const truck = useTruck();
  const truckNow = truck && freshReading(truck.reading, Date.now()) ? truck.reading : null;
  const ahead = tracked && truckNow?.soc != null ? chargeAhead(schedule, tracked.mile, truckNow.soc, input.scenario) : null;
  const [etaNote, setEtaNote] = useState<string | null>(null);
  // Fetched ahead, because the share sheet only opens straight after a tap.
  const [familyUrl, setFamilyUrl] = useState<string | null>(null);
  const truckLink = truck?.link ?? null;
  useEffect(() => {
    setFamilyUrl(null);
    if (!truckLink) return;
    familyLink(truckLink).then(setFamilyUrl, () => setFamilyUrl(null));
  }, [truckLink]);

  const shareEta = async () => {
    const words = tracked ? ` (${gapWords(tracked.gapMinutes).toLowerCase()})` : "";
    const text = `${cleanName(day.fromName)} to ${cleanName(day.toName)}: arriving about ${formatClock(arrive)}${words}. Could be ${formatClock(day.arriveAbs.best + shift)} to ${formatClock(day.arriveAbs.worst + shift)}.`;
    const link = truck?.link;
    if (!link || !familyUrl) {
      void shareText("Rover ETA", text);
      return;
    }
    // With the truck linked, the family gets a page that keeps itself up to date.
    void shareText("Rover ETA", `${text} Live: ${familyUrl}`);
    setEtaNote(null);
    const gap = tracked ? (beforeWork ? tracked.rawGapMinutes : tracked.gapMinutes) : 0;
    const next = schedule.stops.find((stop) => stop.kind !== "depart" && stop.kind !== "arrive" && (tracked ? stop.mile > tracked.mile + 0.5 : stop.arriveAbs >= props.nowAbs));
    try {
      await postEta(link, {
        etaAt: tripInstant(arrive).getTime(),
        destination: cleanName(day.toName),
        milesLeft: tracked ? Math.max(0, day.miles - tracked.mile) : day.miles,
        next: next ? cleanName(next.name) : null,
        status: gap > 30 ? "late" : gap > 10 ? "watch" : "ok",
        statusText: tracked ? gapWords(gap) : `Leaving ${formatClock(day.departAbs)}`,
        arrived: !!tracked && day.miles - tracked.mile < 0.5,
      });
    } catch (err) {
      setEtaNote(err instanceof Error ? `The live page didn't update: ${err.message}` : null);
    }
  };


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
          <b>{cleanName(day.fromName)}</b> → <b>{cleanName(day.toName)}</b>
          {dayId === "FRI" || dayId === "MON" ? (input.route === "BYPASS" ? " · Tappan Zee" : " · I-95 Bronx") : ""}
        </div>
        <div className="tiles">
          <div className="tile wide">
            <div className="k">ARRIVE</div>
            <div className="v xl">{formatClock(arrive)}</div>
            <div className="s">
              {tracked ? gapWords(tracked.gapMinutes) : `Leave ${formatClock(day.departAbs)}`}
              {throwAtHome && !tracked ? ` · throw first, rolling ${formatClock(firstMove.departAbs)}` : ""}
              {day.pushedByRest ? " · held for rest" : ""}
            </div>
          </div>
          <div className="tile">
            <div className="k">DRIVE</div>
            <div className={`v ${day.driveHours.likely > LIMIT_HOURS ? "st-fail" : day.driveHours.likely >= 8 ? "st-warn" : ""}`}>
              {formatHours(day.driveHours.likely)}h
            </div>
            <div className="s">of 8.5 · holds {Math.round(dayOdds.underLimit * 100)}%</div>
          </div>
          <div className="tile">
            <div className="k">CHARGE STOPS</div>
            <div className="v">{day.chargeStopCount}</div>
            <div className="minibar" aria-label={`Lowest charge ${formatPercent(day.minSoc)}, floor 20%`}>
              <i className={day.minSoc < 0.15 ? "low" : ""} style={{ width: `${Math.round(day.minSoc * 100)}%` }} />
              <b style={{ left: "20%" }} />
            </div>
            <div className="s">lowest {formatPercent(day.minSoc)} · floor 20%</div>
          </div>
        </div>
        <RangeBar
          min={day.arriveAbs.best - 30}
          max={day.arriveAbs.worst + 30}
          best={day.arriveAbs.best}
          worst={day.arriveAbs.worst}
          likely={day.arriveAbs.likely}
          plan={Math.abs(base.arriveAbs.likely - day.arriveAbs.likely) > 1 ? base.arriveAbs.likely : undefined}
          limit={dayId === "FRI" ? 2 * 1440 + 17 * 60 : undefined}
          limitLabel={dayId === "FRI" ? "5 PM" : undefined}
          left={`BEST ${formatClock(day.arriveAbs.best)}`}
          right={`WORST ${formatClock(day.arriveAbs.worst)}`}
        />
        {dayId === "FRI" && odds.days.FRI.bySoftLock != null && (
          <div className="sub">
            Bethany by 5:00 PM in {Math.round(odds.days.FRI.bySoftLock * 100)}% of runs, by 7:00 PM in{" "}
            {Math.round((odds.days.FRI.byHardLock ?? 0) * 100)}%.
          </div>
        )}
        <div className="btn-row three">
          <button className="btn solid" onClick={props.onChecklist}>
            PRE-FLIGHT
          </button>
          <button className="btn" onClick={props.onDrive}>
            DRIVE
          </button>
          <button className="btn" onClick={() => void shareEta()}>
            SHARE ETA
          </button>
        </div>
        {etaNote && <p className="note warn-text">{etaNote}</p>}
      </section>

      {dayId === "THU" && offRoute && day.workArrive && (
        <section className="panel banner tight" aria-label="LIVE check">
          <span className="label">LIVE · {formatClock(day.workArrive.windowStart ?? 0)}</span>
          <p className="sub">Off route, so Rover can't check Florence timing. Get back on I-95 or use the Tesla ETA.</p>
        </section>
      )}
      {risk && day.workArrive && (
        <section className={`panel banner ${risk.level}`} aria-label="LIVE check">
          <div className="row">
            <span className="label">
              LIVE · {formatClock(risk.windowStart)} to {formatClock(day.workArrive.windowEnd ?? risk.windowStart)}
            </span>
            <Glyph tone={risk.level === "ok" ? "ok" : risk.level === "tight" ? "warn" : "fail"} size={18} />
          </div>
          <div className="mid">
            Florence {formatClock(risk.projectedAbs)} ·{" "}
            {risk.marginMinutes >= 0 ? `${span(risk.marginMinutes)} to set up` : `${span(risk.marginMinutes)} late`}
          </div>
          {risk.level !== "ok" && (
            <p className="sub">
              {risk.fallback
                ? `Pull over at ${risk.fallback.name} (mi ${Math.round(risk.fallback.mile)}) and take LIVE from there, or join from the passenger seat while Kat drives.`
                : "Join LIVE from the passenger seat while Kat drives the rest of the way."}
            </p>
          )}
          {risk.level === "ok" && !tracked && (
            <p className="sub">On time in {Math.round((odds.days.THU.byLive ?? 0) * 100)}% of simulated runs. Tracking updates this live.</p>
          )}
        </section>
      )}

      <section className="panel" aria-label="Plan against actual">
        <div className="row">
          <span className="label">Plan vs actual</span>
          {gps.on && gps.point && !gps.error && <span className="st-word st-ok">● GPS</span>}
          {props.fixSource === "truck" && <span className="st-word st-ok">● TRUCK</span>}
        </div>
        {truck?.link && <TruckRow truck={truck} ahead={ahead} />}
        {!gps.on && props.fixSource !== "truck" && (
          <div className="btn-row">
            <button className="btn" onClick={gps.start}>
              TRACK ON
            </button>
            <span className="note" style={{ alignSelf: "center" }}>
              Works offline. Drive mode keeps the screen awake.
            </span>
          </div>
        )}
        {gps.on && !reading && !gps.error && props.trackingOther && (
          <p className="sub">Tracking {SOL[props.trackingOther]}. Open that day to see the gap.</p>
        )}
        {gps.on && !reading && !gps.error && !props.trackingOther && <p className="sub">Waiting for a location fix…</p>}
        {gps.error && <p className="sub warn-text">{gps.error}</p>}
        {reading && reading.offPlanClock && (
          <p className="sub">The phone's clock is far from {SOL[dayId]}'s plan, so there's no gap to read today.</p>
        )}
        {reading && !reading.onRoute && !reading.offPlanClock && (
          <p className="sub">
            You're {Math.round(reading.offRouteMiles)} mi from {SOL[dayId]}'s route.
          </p>
        )}
        {tracked && (
          <>
            <div className="row" style={{ marginTop: 6 }}>
              <div className={`mid ${(beforeWork ? tracked.rawGapMinutes : tracked.gapMinutes) > 30 ? "st-warn" : ""}`}>
                {tracked.parkedAt ? `Parked at ${cleanName(tracked.parkedAt)}` : gapWords(beforeWork ? tracked.rawGapMinutes : tracked.gapMinutes)}
              </div>
              <div className="sub mono">
                mi {Math.round(tracked.mile)} / {Math.round(day.miles)}
              </div>
            </div>
            <div className="gap">
              <div className="meter">
                <i style={{ width: `${Math.round(tracked.fraction * 100)}%` }} />
                <b
                  title="Where the plan has you now"
                  style={{ left: `${Math.round(Math.max(0, Math.min(1, plannedFraction(schedule, props.nowAbs))) * 100)}%` }}
                />
              </div>
            </div>
            {beforeWork && Math.round(tracked.rawGapMinutes) !== Math.round(tracked.gapMinutes) && (
              <p className="note">The parked time at Florence absorbs this, so the hotel arrival holds.</p>
            )}
          </>
        )}
        {gps.on && (
          <button className="btn ghost" onClick={gps.stop}>
            TRACK OFF
          </button>
        )}
        <details className="manual">
          <summary>No signal? Type Tesla's drive minutes</summary>
          {chain.slice(0, -1).map((from, i) => {
            const id = legId(from, chain[i + 1]);
            const to = maybeNode(chain[i + 1])?.name ?? chain[i + 1];
            return (
              <label className="row manual-row" key={id}>
                <span className="sub">To {cleanName(to)}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="min"
                  value={props.manualEta[id] ?? ""}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    props.setManualEta(id, e.target.value === "" || !Number.isFinite(value) || value <= 0 ? null : value);
                  }}
                />
              </label>
            );
          })}
          <p className="note">Minutes replace the plan's estimate for that leg until cleared.</p>
        </details>
      </section>

      {(decisions.deadlines.length > 0 || decisions.late.length > 0 || compare || alerts.length > 0) && (
        <section className="panel" aria-label="Decisions and alerts">
          <span className="label">Decisions and alerts</span>
          {alerts.map((alert) => (
            <div className="flag" key={alert.id}>
              <Glyph tone={/extreme|severe/i.test(alert.severity) ? "fail" : "warn"} />
              <div>
                <div className="t">{alert.event}</div>
                <div className="c">{alert.headline}</div>
              </div>
            </div>
          ))}
          {decisions.deadlines.map((d) => (
            <div className="flag" key={`${d.letter}-${d.atAbs}`}>
              <Glyph tone="warn" />
              <div>
                <div className="t">{d.text.title}</div>
                <div className="c">{d.text.detail}</div>
              </div>
            </div>
          ))}
          {decisions.late.map((l) => {
            const hotel = maybeNode(last.nodeId);
            const phone = hotel?.type === "hotel" ? hotel.phone : undefined;
            return (
              <div className="flag" key={l.place}>
                <Glyph tone="warn" />
                <div className="c">
                  {l.message}
                  {phone && (
                    <span className="spot-actions">
                      <a className="mini" href={`tel:+1${phone.replace(/\D/g, "")}`} aria-label={`Call ${hotel?.name}, ${phone}`}>
                        CALL
                      </a>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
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

      {bands.length > 0 && (
        <section className="panel" aria-label="Road weather">
          <span className="label">Road weather</span>
          <div className="bands">
            {bands.map((band, i) => (
              <div className="band" key={i}>
                <Glyph tone={SEVERITY_TONE[band.severity] ?? "ok"} size={14} />
                <span className="mono">{formatClock(tripAbs(new Date(band.startTime)))}</span>
                <span>
                  {band.condition} near {band.nearPlace}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel" aria-label="Stops">
        <div className="row">
          <span className="label">Stops · tap to open</span>
          <span className="note">{wxById.size > 0 ? "Forecast loaded" : "No forecast yet"}</span>
        </div>
        <ol className="timeline" style={{ marginTop: 10 }}>
          {schedule.stops.map((stop, index) => {
            const brk = schedule.breaks.find((b) => b.beforeStop === index)?.suggestion;
            const wx = wxById.get(stop.id);
            const baby = babyById.get(stop.id);
            const expanded = isOpen(stop.id);
            const alert = stop.tasks.some((t) => t.alert);
            const breakRow = brk && (
              <li key={`${stop.id}-break`} className="tl break" aria-label={`Optional break at ${brk.spot.name}`}>
                <div className="time">{formatClock(brk.atAbs + (tracked && brk.mile > tracked.mile ? shift : 0))}</div>
                <div className="rail">
                  <span className="node" />
                </div>
                <div>
                  <div className="what">{brk.spot.name}</div>
                  <div className="meta">
                    Optional break for Brody · mi {Math.round(brk.mile)} · {BREAK_MIN} min
                    {brk.spot.note ? ` · ${brk.spot.note}` : ""}
                    <SpotActions spot={brk.spot} />
                  </div>
                </div>
              </li>
            );
            return [
              breakRow,
              <li key={stop.id} className={`tl ${stop.kind} ${expanded ? "open" : ""}`}>
                <div className="time">{formatClock(stop.arriveAbs + (tracked && stop.mile > tracked.mile ? (stop.kind === "arrive" ? shift : stop.mile <= (workStop?.mile ?? Infinity) ? rawShift : shift) : 0))}</div>
                <div className="rail">
                  <span className="node" />
                </div>
                <div>
                  <button className="stop-head" onClick={() => setOpen((o) => ({ ...o, [stop.id]: !expanded }))} aria-expanded={expanded}>
                    <span className="what">{cleanName(stop.name)}</span>
                    <span className="icons">
                      {(stop.kind === "charge" || stop.kind === "work") && <StopIcon name="charge" label="Charging" />}
                      {stop.kind === "work" && <StopIcon name="work" label="LIVE work stop" />}
                      {stop.food && <StopIcon name="food" label="Food run" />}
                      {stop.field && <StopIcon name="throw" label="Nash's throw" />}
                      {stop.kind === "arrive" && <StopIcon name="bed" label="Overnight" />}
                      {alert && <StopIcon name="alert" label="Needs attention" />}
                    </span>
                  </button>
                  <div className="meta">
                    {stop.kind === "depart" ? "Depart" : `mi ${Math.round(stop.mile)}`}
                    {stop.minutes > 0 ? ` · ${Math.round(stop.minutes)} min` : ""}
                    {wx ? ` · ${Math.round(wx.tempF)}°F ${wx.condition}` : ""}
                  </div>
                  {expanded && (
                    <>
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
                    </>
                  )}
                </div>
              </li>,
            ];
          })}
        </ol>
      </section>

      <section className="panel" aria-label="Flags">
        <span className="label">Flags</span>
        {dayFlags.length === 0 && <p className="empty">Nothing flagged on {day.weekday}.</p>}
        {fieldMoved && day.flags.some((flag) => flag.ruleId === "DAYLIGHT_FIELDS") && (
          <p className="note">
            The midday field would fall after dark, so Nash's throw moves to {cleanName(fieldMoved.name)} at{" "}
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
      </section>
    </div>
  );
}

function placeLine(place: Place): string {
  const bits = [place.name];
  if (place.minutes) bits.push(`${place.minutes} min`);
  if (place.hours) bits.push(place.hours);
  if (place.dish) bits.push(place.dish);
  if (place.verified === false) bits.push("unverified");
  if (place.note) bits.push(place.note);
  return bits.join(" · ");
}

const STATE_NOTE: Record<OpenState, string> = {
  open: "",
  unknown: "",
  closing: " · closes soon after you get there",
  closed: " · closed by the time you get there",
};

function pickLine(choice: { pick: Place; state: OpenState; skipped: Place | null; backup: Place | null }): string {
  const lead = choice.skipped ? `${choice.skipped.name} is closed by then, so: ` : "";
  const tail = choice.backup ? ` (backup: ${choice.backup.name})` : "";
  return lead + placeLine(choice.pick) + STATE_NOTE[choice.state] + tail;
}

function TruckRow({ truck, ahead }: { truck: NonNullable<ReturnType<typeof useTruck>>; ahead: ReturnType<typeof chargeAhead> }) {
  const r = truck.reading;
  const stale = r?.at != null && Date.now() - r.at > 10 * 60_000;
  return (
    <div className="truck-row">
      <div className="row">
        <span className="sub mono">
          TRUCK {r && r.state !== "unlinked" ? truckLine(r) : truck.busy ? "reading…" : "no reading yet"}
        </span>
        <button className="mini" disabled={truck.busy} onClick={() => void truck.refresh(r?.state === "asleep")}>
          {r?.state === "asleep" ? "WAKE" : "READ"}
        </button>
      </div>
      {r?.at != null && (stale || r.state === "asleep") && <p className="note">Last reading {agoWords(r.at)}.</p>}
      {r?.note && <p className="note">{r.note}</p>}
      {truck.error && <p className="note warn-text">{truck.error}</p>}
      {ahead && (
        <p className={`sub ${ahead.arrivePct < 12 ? "warn-text" : ""}`}>
          {ahead.arrivePct <= 0
            ? `At today's ${Math.round(r?.soc ?? 0)}%, you'd need a charge before ${cleanName(ahead.stop.name)}, ${Math.round(ahead.milesToGo)} mi away. The plan arrives with ${ahead.planPct}%.`
            : `About ${ahead.arrivePct}% at ${cleanName(ahead.stop.name)} in ${Math.round(ahead.milesToGo)} mi. The plan arrives with ${ahead.planPct}%.`}
        </p>
      )}
    </div>
  );
}

function SpotActions({ spot }: { spot: Spot }) {
  const truck = useTruck();
  const [sent, setSent] = useState<"idle" | "sending" | "sent" | "shared" | "failed">("idle");
  const [why, setWhy] = useState<string | null>(null);
  const send = async () => {
    const text = spotText(spot);
    // After a failed send, the next tap goes to the share sheet, which reaches the Tesla app.
    if (truck?.link && sent !== "failed") {
      setSent("sending");
      const result = await truck.send(text);
      if (result?.ok) {
        setSent("sent");
        setWhy(null);
        return;
      }
      setWhy(result?.note ?? "The truck didn't take it.");
      setSent("failed");
      return;
    }
    if (await shareText(spot.name, text)) setSent(truck?.link ? "shared" : "idle");
  };
  const label = { idle: "SEND", sending: "SENDING", sent: "SENT", shared: "SHARED", failed: "SHARE" }[sent];
  return (
    <span className="spot-actions">
      <a className="mini" href={mapsUrl(spot)} target="_blank" rel="noreferrer">
        MAP
      </a>
      {spot.phone && (
        <a className="mini" href={`tel:+1${spot.phone.replace(/\D/g, "")}`} aria-label={`Call ${spot.name}, ${spot.phone}`}>
          CALL
        </a>
      )}
      <button
        className={`mini ${sent === "sent" ? "st-ok" : sent === "failed" ? "warn-text" : ""}`}
        disabled={sent === "sending"}
        title={why ?? (truck?.link ? "Send to the truck's navigation" : "Share to the Tesla app")}
        onClick={() => void send()}
      >
        {label}
      </button>
      {sent === "failed" && why && <span className="note warn-text spot-why">{why} Tap Share to send it from the phone.</span>}
    </span>
  );
}

/** Lodging, food, walk and throw, coffee and charging for one stop, each with Map and Send. */
function StopKit({ stop }: { stop: ScheduleStop }) {
  const node = maybeNode(stop.nodeId);
  const places = placesFor(stop.nodeId);
  const rows: { k: string; v: string; spot?: Spot; muted?: boolean }[] = [];
  const isHotel = node?.type === "hotel";
  if (stop.kind === "arrive" && isHotel && node?.notes) {
    rows.push({
      k: "LODGING",
      v: `${node.name} · ${node.notes.replace(/ Verified on hilton\.com.*$/, "")}`,
      spot: { name: node.name, address: node.address, lat: node.lat, lon: node.lon, phone: node.phone },
    });
  }
  if (stop.kind === "charge" || stop.kind === "work") {
    const kw = node?.kw ? ` · ${node.kw} kW peak${node.stalls ? `, ${node.stalls} stalls` : ""}` : "";
    rows.push({
      k: "CHARGE",
      v: `${stop.name}${kw} · about ${Math.round(stop.minutes)} min parked`,
      spot: stop.point ? { name: `Tesla Supercharger ${stop.name}`, lat: stop.point.lat, lon: stop.point.lon, address: node?.address } : undefined,
    });
  }
  // Check hours against when the truck is actually there, so a place that shuts before arrival hands over to its backup.
  const arriveClock = stop.arriveAbs;
  const leaveClock = Math.max(stop.departAbs, stop.arriveAbs);
  const food = stop.kind === "depart" ? null : pickOpen(places.food, arriveClock, leaveClock);
  if (food) {
    const lead = stop.food ? "Planned food run: " : "";
    rows.push({ k: "FOOD", v: lead + pickLine(food), spot: food.pick, muted: food.state === "closed" });
  } else if (stop.food) {
    rows.push({ k: "FOOD", v: "Takeout pick not checked yet", muted: true });
  }
  const coffee = stop.kind === "arrive" ? null : pickOpen(places.coffee, arriveClock, leaveClock);
  if (coffee) rows.push({ k: "COFFEE", v: pickLine(coffee), spot: coffee.pick, muted: coffee.state === "closed" });
  if (stop.field) {
    const fields = places.field ?? [];
    rows.push(
      fields.length > 0
        ? {
            k: "THROW",
            v: placeLine(fields[0]) + (fields[1] ? ` (backup: ${fields[1].name})` : ""),
            spot: fields[0].address || fields[0].lat != null ? fields[0] : undefined,
          }
        : { k: "THROW", v: "Open field not checked yet near this stop", muted: true },
    );
  }
  // Thursday's work stop: Kat walks Nash on the leash, so the field list becomes a walk spot.
  if (stop.kind === "work" && !stop.field && places.field?.[0]) {
    const spot = places.field[0];
    rows.push({ k: "WALK", v: placeLine(spot), spot: spot.address || spot.lat != null ? spot : undefined });
  }
  if (rows.length === 0) return null;
  return (
    <ul className="tasks kit">
      {rows.map((row) => (
        <li key={row.k} className={row.muted ? "muted" : ""}>
          <span className="who">{row.k}</span>
          <span>
            {row.v}
            {row.spot && <SpotActions spot={row.spot} />}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Share of the day's miles the plan expects to be done at this moment. */
function plannedFraction(schedule: DaySchedule, nowAbs: number): number {
  const { stops } = schedule;
  if (nowAbs <= stops[0].departAbs) return 0;
  for (let i = 1; i < stops.length; i += 1) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (nowAbs <= next.arriveAbs) {
      const t = (nowAbs - prev.departAbs) / Math.max(1, next.arriveAbs - prev.departAbs);
      return (prev.mile + Math.max(0, t) * (next.mile - prev.mile)) / schedule.totalMiles;
    }
    if (nowAbs <= next.departAbs) return next.mile / schedule.totalMiles;
  }
  return 1;
}
