import { useEffect, useMemo, useState } from "react";
import { DAY_ORDER, planTrip, tripOdds, withChoice, type DayId } from "./engine";
import { useLivePlan } from "./conditions/hooks";
import { tripAbs } from "./conditions/time";
import { useTripState } from "./state/useTripState";
import { daySchedule, scheduleTone, type DaySchedule } from "./rover/schedule";
import { activeDay, readTrack } from "./rover/tracking";
import { requestPersist } from "./rover/log";
import { Glyph, Patch, SOL, TabIcon } from "./ui/parts";
import { Today } from "./ui/Today";
import { Options } from "./ui/Options";
import { Traverse } from "./ui/Traverse";
import { Log } from "./ui/Log";
import { Checklist, DriveMode, Settings } from "./ui/Sheets";
import { useGps, useNow } from "./ui/useDevice";

type Tab = "today" | "traverse" | "options" | "log";

const NIGHT_KEY = "cyberrover-night";

export default function App() {
  const { input, setInput } = useTripState();
  const baseline = useMemo(() => planTrip(input), [input]);
  const live = useLivePlan(input);
  const plan = live.data?.plan ?? baseline;
  const odds = useMemo(() => tripOdds(input, 400), [input]);
  const now = useNow();
  const nowAbs = tripAbs(new Date(now));
  const [tab, setTab] = useState<Tab>("today");
  const [dayId, setDayId] = useState<DayId>(() => activeDay(baseline, nowAbs));
  const [sheet, setSheet] = useState<"settings" | "checklist" | null>(null);
  const [drive, setDrive] = useState(false);
  const [night, setNight] = useState<boolean>(() => {
    try {
      return localStorage.getItem(NIGHT_KEY) === "on";
    } catch {
      return false;
    }
  });
  const gps = useGps();

  useEffect(() => {
    document.documentElement.dataset.night = night ? "on" : "off";
    try {
      localStorage.setItem(NIGHT_KEY, night ? "on" : "off");
    } catch {
      /* ignore */
    }
  }, [night]);

  useEffect(() => {
    void requestPersist();
  }, []);

  const schedules = useMemo(() => {
    const out = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) out[id] = daySchedule(plan, input, id);
    return out;
  }, [plan, input]);

  const tracking = activeDay(plan, gps.at ? tripAbs(new Date(gps.at)) : nowAbs);
  const reading = useMemo(() => {
    if (!gps.point || !gps.at) return null;
    return readTrack(schedules[tracking], { point: gps.point, nowAbs: tripAbs(new Date(gps.at)) });
  }, [gps.point, gps.at, schedules, tracking]);
  const dayReading = reading && reading.dayId === dayId ? reading : null;

  return (
    <div className="app">
      <header className="topbar">
        <Patch />
        <span className="wordmark">CYBERROVER</span>
        <span className="spacer" />
        <button className={`icon-btn ${night ? "on" : ""}`} onClick={() => setNight((n) => !n)} aria-pressed={night}>
          NIGHT
        </button>
        <button className="icon-btn" onClick={() => setSheet("settings")}>
          SET
        </button>
      </header>

      <nav className="sols" aria-label="Drive days">
        {DAY_ORDER.map((id) => {
          const day = plan.days.find((d) => d.id === id)!;
          return (
            <button key={id} className={`sol ${id === dayId ? "sel" : ""}`} onClick={() => setDayId(id)} aria-current={id === dayId}>
              <div className="n">{SOL[id].replace("SOL ", "S")}</div>
              <div className="d">{day.shortLabel}</div>
              <div className="g">
                <Glyph tone={scheduleTone(schedules[id])} size={10} />
              </div>
            </button>
          );
        })}
      </nav>

      <main>
        {tab === "today" && (
          <Today
            plan={plan}
            baseline={baseline}
            input={input}
            dayId={dayId}
            schedule={schedules[dayId]}
            odds={odds}
            live={live.data}
            liveUpdatedAt={live.updatedAt}
            liveError={live.error}
            gps={gps}
            reading={dayReading}
            onChecklist={() => setSheet("checklist")}
            onDrive={() => setDrive(true)}
          />
        )}
        {tab === "traverse" && (
          <Traverse
            schedules={schedules}
            activeDay={tracking}
            reading={reading}
            gpsPoint={gps.point}
            onPickDay={(id) => {
              setDayId(id);
              setTab("today");
            }}
          />
        )}
        {tab === "options" && <Options input={input} plan={baseline} onPick={(day, letter) => setInput(withChoice(input, day, letter))} />}
        {tab === "log" && <Log gps={gps} reading={reading} place={plan.days.find((d) => d.id === tracking)!.toName} />}
        <p className="note" style={{ padding: "16px var(--pad)" }}>
          {live.updatedAt
            ? `Live traffic and weather from ${new Date(live.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
            : "Showing the saved plan. Live traffic and weather load when there's signal."}{" "}
          Saved on this phone. Works offline.
        </p>
      </main>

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
      {drive && <DriveMode schedule={schedules[tracking]} reading={reading} onClose={() => setDrive(false)} />}
    </div>
  );
}
