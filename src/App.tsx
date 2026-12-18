import { useExtraStops } from "./state/extraStops";
import { useEffect, useMemo, useRef, useState } from "react";
import { DAY_ORDER, planTrip, tripOdds, withChoice, type DayId } from "./engine";
import { useLivePlan } from "./conditions/hooks";
import { tripAbs } from "./conditions/time";
import { userNotes } from "./conditions/live";
import { useTripState } from "./state/useTripState";
import { lockDriven, samePlan, shareUrl, takeSharedPicks, useWhatIfState } from "./state/whatIf";
import { AppliedBar, WhatIfSheet, type SheetSnap } from "./ui/WhatIf";
import type { PlanInput } from "./engine";
import { daySchedule, scheduleTone, type DaySchedule } from "./rover/schedule";
import { activeDay, readTrack } from "./rover/tracking";
import { readLog, requestPersist } from "./rover/log";
import { Glyph, Icon, Patch, SOL, TabIcon, Wordmark } from "./ui/parts";
import { Today, cleanName } from "./ui/Today";
import { Options } from "./ui/Options";
import { Traverse } from "./ui/Traverse";
import { Log } from "./ui/Log";
import { Checklist, DriveMode, Settings } from "./ui/Sheets";
import { useGps, useNow } from "./ui/useDevice";
import { PairBanner } from "./ui/TruckPanel";
import { TruckProvider, useTruckState } from "./truck/useTruck";
import { freshReading } from "./truck/charge";
import { pointsFromLog, readHistory, recordReading, truckTruth } from "./truck/truth";

type Tab = "today" | "traverse" | "options" | "log";

/** The parts of a plan that a what-if or a shared link can change. */
function picksOf(p: PlanInput): Partial<PlanInput> {
  const { selections, departures, scenario, startSocWednesday, morningSoc, route, workWindow } = p;
  return { selections, departures, scenario, startSocWednesday, morningSoc, route, workWindow };
}

const NIGHT_KEY = "cyberrover-night";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "on";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "on" : "off");
  } catch {
    /* private mode */
  }
}

export default function App() {
  const { input, setInput } = useTripState();
  const now = useNow();
  const nowAbs = tripAbs(new Date(now));
  const gps = useGps();
  const [drive, setDrive] = useState(false);
  const rawPlan = useMemo(() => planTrip(input), [input]);
  // During a drive day (from half an hour before leaving to an hour after the latest arrival), keep the truck's reading fresh.
  const driveDay = rawPlan.days.some((d) => nowAbs >= d.departAbs - 30 && nowAbs <= d.arriveAbs.worst + 60);
  const truck = useTruckState(gps.on || drive || driveDay);
  // The phone's GPS comes first. Without it, a fresh reading from the truck stands in.
  const truckFix = !gps.point && freshReading(truck.reading, now) && truck.reading.lat != null && truck.reading.lon != null ? truck.reading : null;
  const fix = gps.point && gps.at
    ? { point: gps.point, at: gps.at, source: "gps" as const }
    : truckFix
      ? { point: { lat: truckFix.lat!, lon: truckFix.lon! }, at: truckFix.at!, source: "truck" as const }
      : null;

  // The truck's own numbers go into the plan: its charge when a day starts (or carried back from the road before any
  // charge that day), and the miles per kWh it has actually driven. The settings stay as typed; this is laid over them.
  useEffect(() => recordReading(truck.reading), [truck.reading]);
  const rawSchedules = useMemo(() => {
    const out = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) out[id] = daySchedule(rawPlan, input, id);
    return out;
  }, [rawPlan, input]);
  const rawTracking = activeDay(rawPlan, fix ? tripAbs(new Date(fix.at)) : nowAbs);
  const rawTrack = useMemo(
    () => (fix ? readTrack(rawSchedules[rawTracking], { point: fix.point, nowAbs: tripAbs(new Date(fix.at)) }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fix?.point.lat, fix?.point.lon, fix?.at, rawSchedules, rawTracking],
  );
  const nowMinute = Math.floor(nowAbs);
  const truth = useMemo(
    () =>
      truck.link
        ? truckTruth({ input, reading: truck.reading, now: Date.now(), nowAbs: nowMinute, schedules: rawSchedules, track: rawTrack, points: [...readHistory(), ...pointsFromLog(readLog())] })
        : { notes: [] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [truck.link, truck.reading, nowMinute, rawSchedules, rawTrack, input],
  );
  const extra = useExtraStops();
  const planInput = useMemo<PlanInput>(() => {
    const withTruth =
      truth.startSocByDay || truth.efficiencyScale || truth.liveAnchor
        ? { ...input, startSocByDay: truth.startSocByDay, efficiencyScale: truth.efficiencyScale, liveAnchor: truth.liveAnchor }
        : input;
    return extra.stops.length > 0 ? { ...withTruth, extraStops: extra.stops } : withTruth;
  }, [input, truth, extra.stops]);
  const baseline = useMemo(() => planTrip(planInput), [planInput]);
  const live = useLivePlan(planInput);
  // Live results belong to the choices they were computed for; after a change, show the new plan until they catch up.
  const liveData =
    live.data && JSON.stringify(live.data.plan.input.selections) === JSON.stringify(input.selections) ? live.data : null;
  const plan = liveData?.plan ?? baseline;
  const odds = useMemo(() => tripOdds(planInput, 400), [planInput]);
  const [tab, setTab] = useState<Tab>("today");
  const [dayId, setDayId] = useState<DayId>(() => activeDay(baseline, nowAbs));
  const [sheet, setSheet] = useState<"settings" | "checklist" | null>(null);
  const [night, setNight] = useState<boolean>(() => readFlag(NIGHT_KEY));

  useEffect(() => {
    document.documentElement.dataset.night = night ? "on" : "off";
    writeFlag(NIGHT_KEY, night);
  }, [night]);

  useEffect(() => {
    void requestPersist();
  }, []);

  // What-if: a sandbox copy of the picks. Nothing in it touches the plan until "Make this the plan".
  const { whatIf, setWhatIf } = useWhatIfState();
  const [sharedIn, setSharedIn] = useState(false);
  const [undo, setUndo] = useState<PlanInput | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  // The what-if is a layer on the Traverse map. Hiding it keeps the picks for later.
  const [wiShown, setWiShown] = useState<boolean>(() => whatIf != null);
  const [snap, setSnap] = useState<SheetSnap>("slim");
  // How far the slim sheet's top sits from the bottom of the screen, so the day map can stop above it.
  const [sheetGap, setSheetGap] = useState<number | null>(null);
  const baseSchedules = useMemo(() => {
    const out = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) out[id] = daySchedule(baseline, planInput, id);
    return out;
  }, [baseline, planInput]);
  // A day counts as driven once its planned arrival has passed.
  const driven = useMemo(
    () => new Set(DAY_ORDER.filter((id) => baseSchedules[id].stops[baseSchedules[id].stops.length - 1].arriveAbs < nowAbs)),
    // Recheck on the minute, not every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseSchedules, Math.floor(nowAbs)],
  );
  const sandbox = useMemo(() => (whatIf ? lockDriven(whatIf, input, driven) : null), [whatIf, input, driven]);
  const sandboxPlan = useMemo(() => (sandbox && wiShown && tab === "traverse" ? planTrip(sandbox) : null), [sandbox, wiShown, tab]);
  const sandboxSchedules = useMemo(() => {
    if (!sandbox || !sandboxPlan) return null;
    const out = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) out[id] = daySchedule(sandboxPlan, sandbox, id);
    return out;
  }, [sandbox, sandboxPlan]);
  const sandboxOdds = useMemo(() => (sandbox && sandboxPlan ? tripOdds(sandbox, 400) : null), [sandbox, sandboxPlan]);
  const showSandbox = wiShown && sandbox != null;

  useEffect(() => {
    const shared = takeSharedPicks();
    if (shared) {
      setWhatIf({ ...input, ...picksOf(shared) });
      setWiShown(true);
      setSnap("slim");
      setSharedIn(true);
      setTab("traverse");
    }
    // Read the address once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sharePicks = async (picks: PlanInput) => {
    const url = shareUrl(picks, window.location.href);
    try {
      if (navigator.share) {
        await navigator.share({ title: "Rover picks", text: "Rover picks for the Bethany drive. Open on your phone to see them.", url });
        setShareNote(null);
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareNote("Link copied. Paste it in a text to Kat. It opens as a what-if on her phone.");
    } catch {
      setShareNote(null);
    }
  };

  const schedules = useMemo(() => {
    const out = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) out[id] = daySchedule(plan, planInput, id);
    return out;
  }, [plan, planInput]);

  const tracking = activeDay(plan, fix ? tripAbs(new Date(fix.at)) : nowAbs);
  const fixLat = fix?.point.lat;
  const fixLon = fix?.point.lon;
  const fixAt = fix?.at;
  const reading = useMemo(() => {
    if (fixLat == null || fixLon == null || fixAt == null) return null;
    return readTrack(schedules[tracking], { point: { lat: fixLat, lon: fixLon }, nowAbs: tripAbs(new Date(fixAt)) });
  }, [fixLat, fixLon, fixAt, schedules, tracking]);
  const dayReading = reading && reading.dayId === dayId ? reading : null;
  const trackingDay = plan.days.find((d) => d.id === tracking)!;
  const limitations = userNotes(liveData?.limitations ?? []);
  // The rings are the data orbiting the drive: when the ETA on screen moves or fresh traffic lands, the mark runs one lap.
  const shownDay = plan.days.find((d) => d.id === dayId)!;
  const etaKey = `${live.updatedAt ?? ""}|${Math.round(shownDay.arriveAbs.likely + (dayReading ? dayReading.gapMinutes : 0))}`;
  const lastEta = useRef({ dayId, etaKey });
  const [spin, setSpin] = useState(0);
  useEffect(() => {
    const was = lastEta.current;
    lastEta.current = { dayId, etaKey };
    // Switching days changes the clock too, but that isn't news.
    if (was.dayId === dayId && was.etaKey !== etaKey) setSpin((n) => n + 1);
  }, [dayId, etaKey]);

  return (
    <TruckProvider value={truck}>
    <div className={`app ${tab === "traverse" && (showSandbox || undo) ? "with-sheet" : ""}`}>
      <header className="topbar">
        <h1 className="brand">
          <Patch key={spin} master="large" orbit={spin ? 1 : undefined} />
          <Wordmark />
          <span className="sr-only">Rover</span>
        </h1>
        <span className="spacer" />
        <button
          className={`icon-btn ${night ? "on" : ""}`}
          onClick={() => setNight((n) => !n)}
          aria-pressed={night}
          aria-label="Night mode"
          title="Night mode"
        >
          <Icon name="moon" size={20} />
        </button>
        <button className="icon-btn" onClick={() => setSheet("settings")} aria-label="Settings" title="Settings">
          <Icon name="sliders" size={20} />
        </button>
      </header>

      <nav className="sols" aria-label="Drive days">
        {DAY_ORDER.map((id) => {
          const day = plan.days.find((d) => d.id === id)!;
          return (
            <button key={id} className={`sol ${id === dayId ? "sel" : ""}`} onClick={() => setDayId(id)} aria-current={id === dayId}>
              <div className="n">{SOL[id].replace("SOL ", "S")}</div>
              <div className="d">
                <span className="dw">{day.weekday.slice(0, 3)} </span>
                {Number(day.date.slice(8))}
              </div>
              <Glyph tone={scheduleTone(schedules[id])} size={12} />
            </button>
          );
        })}
      </nav>

      <main>
        <PairBanner />
        {tab === "today" && (
          <Today
            plan={plan}
            baseline={baseline}
            input={planInput}
            truthNotes={truth.notes}
            dayId={dayId}
            schedule={schedules[dayId]}
            odds={odds}
            live={liveData}
            manualEta={live.manualEta}
            setManualEta={live.setManualEta}
            gps={gps}
            fixSource={fix?.source ?? null}
            reading={dayReading}
            trackingOther={reading && reading.dayId !== dayId ? reading.dayId : null}
            nowAbs={nowAbs}
            onChecklist={() => setSheet("checklist")}
            onDrive={() => setDrive(true)}
            onOptions={() => setTab("options")}
            onPick={(day, letter) => setInput(withChoice(input, day, letter))}
            onAddStop={extra.add}
            onRemoveStop={extra.remove}
          />
        )}
        {tab === "traverse" && (
          <Traverse
            sheetGap={sheetGap}
            schedules={showSandbox && sandboxSchedules ? sandboxSchedules : schedules}
            planSchedules={baseSchedules}
            sandbox={showSandbox}
            whatIf={{
              on: wiShown,
              saved: whatIf != null && !samePlan(whatIf, input),
              onToggle: () => {
                if (wiShown) {
                  setWiShown(false);
                  return;
                }
                if (!whatIf) setWhatIf(input);
                setWiShown(true);
                setSnap("slim");
                setUndo(null);
                setShareNote(null);
              },
              picks: (sandbox ?? input).selections,
              driven,
              onPick: (day, letter) => {
                if (!sandbox) return;
                setWhatIf(withChoice(sandbox, day, letter));
                setShareNote(null);
              },
              onOpenDay: () => setSnap((s) => (s === "slim" ? "half" : s)),
            }}
            dayId={dayId}
            activeDay={tracking}
            reading={reading}
            gpsPoint={fix?.point ?? null}
            route={(showSandbox && sandbox ? sandbox.route : input.route) ?? "I95"}
            onPickDay={(id) => {
              setDayId(id);
              // With the what-if open, a picked day stays on the map.
              if (!showSandbox) setTab("today");
            }}
          />
        )}
        {tab === "options" && (
          <Options
            input={planInput}
            livePlan={plan}
            isLive={Boolean(live.updatedAt && liveData)}
            schedules={schedules}
            dayId={dayId}
            onPick={(day, letter) => setInput(withChoice(input, day, letter))}
            onTry={(day, letter) => {
              setWhatIf(withChoice(sandbox ?? input, day, letter));
              setWiShown(true);
              setSnap("slim");
              setUndo(null);
              setShareNote(null);
              setDayId(day);
              setTab("traverse");
            }}
          />
        )}
        {tab === "log" && (
          <Log gps={gps} reading={reading} schedule={schedules[tracking]} nowAbs={nowAbs} fromPlace={cleanName(trackingDay.fromName)} toPlace={cleanName(trackingDay.toName)} />
        )}
        {tab === "today" && <div className="footer">
          <Icon name="check" size={14} className={live.updatedAt && liveData ? "live-ok" : undefined} />
          <div className="grow">
          <p>
            {live.updatedAt && liveData
              ? `Live traffic and weather from ${new Date(live.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
              : live.error
                ? `Live data didn't load (${live.error}). Showing the saved plan.`
                : "Showing the saved plan. Live traffic and weather load when there's signal."}{" "}
            Saved on this phone. Works offline.
          </p>
          {limitations.length > 0 && (
            <details className="manual">
              <summary>
                {limitations.length} live data note{limitations.length === 1 ? "" : "s"}
              </summary>
              <ul className="why-list">
                {limitations.map((text, i) => (
                  <li key={i}>
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          </div>
        </div>}
      </main>

      {tab === "traverse" && showSandbox && sandbox && sandboxSchedules && sandboxOdds && (
        <WhatIfSheet
          sandbox={sandbox}
          driven={driven}
          schedules={sandboxSchedules}
          planSchedules={baseSchedules}
          odds={sandboxOdds}
          planOdds={odds}
          changed={!samePlan(sandbox, input)}
          shared={sharedIn}
          shareNote={shareNote}
          dayId={dayId}
          snap={snap}
          onSnap={setSnap}
          onSlimGap={setSheetGap}
          onChange={(next) => {
            setWhatIf(next);
            setShareNote(null);
          }}
          onApply={() => {
            setUndo(input);
            setInput({ ...input, ...picksOf(sandbox) });
            setWhatIf(null);
            setWiShown(false);
            setSharedIn(false);
            setShareNote(null);
          }}
          onHide={() => setWiShown(false)}
          onClear={() => {
            setWhatIf(null);
            setWiShown(false);
            setSharedIn(false);
            setShareNote(null);
          }}
          onShare={() => void sharePicks(sandbox)}
        />
      )}
      {tab === "traverse" && !showSandbox && undo && (
        <AppliedBar
          onUndo={() => {
            setInput(undo);
            setUndo(null);
            setShareNote(null);
          }}
          onShare={() => void sharePicks(input)}
          onClose={() => {
            setUndo(null);
            setShareNote(null);
          }}
          note={shareNote}
        />
      )}

      <nav className="tabs" aria-label="Sections">
        {(["today", "traverse", "options", "log"] as const).map((name) => (
          <button key={name} className={`tab ${tab === name ? "on" : ""}`} onClick={() => setTab(name)} aria-current={tab === name}>
            <TabIcon name={name} />
            {name.toUpperCase()}
          </button>
        ))}
      </nav>

      {sheet === "settings" && <Settings input={input} setInput={setInput} onClose={() => setSheet(null)} />}
      {sheet === "checklist" && <Checklist schedule={schedules[dayId]} onClose={() => setSheet(null)} />}
      {drive && <DriveMode schedule={schedules[tracking]} reading={reading} gps={gps} nowAbs={nowAbs} onClose={() => setDrive(false)} />}
    </div>
    </TruckProvider>
  );
}
