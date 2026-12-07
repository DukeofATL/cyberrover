import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DAY_ORDER, dayById, dayTone, planTrip, type DayId } from "./engine";
import { useTripState } from "./state/useTripState";
import { easternMinutes, inTripWindow } from "./ui/display";
import { Icon, RoverMark } from "./ui/icons";
import { DecideView } from "./components/DecideView";
import { MissionView } from "./components/MissionView";
import { SettingsView } from "./components/SettingsView";
import { TodayView } from "./components/TodayView";

type Tab = "mission" | "today" | "decide" | "settings";
type NightMode = "auto" | "on" | "off";
const NIGHT_KEY = "cyberrover-night-v1";

function useMatch(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export function App() {
  const { input, setInput, focus, setFocus, reset } = useTripState();
  const plan = useMemo(() => planTrip(input), [input]);
  const [tab, setTab] = useState<Tab>(() => (inTripWindow() ? "today" : "mission"));
  const [night, setNight] = useState<NightMode>(() => {
    const saved = localStorage.getItem(NIGHT_KEY);
    return saved === "on" || saved === "off" || saved === "auto" ? saved : "auto";
  });
  const [minute, setMinute] = useState(() => easternMinutes());
  const landscape = useMatch("(orientation: landscape) and (min-width: 800px)");
  const sunset = dayById(plan, focus).sunset;
  const nightOn = night === "on" || (night === "auto" && minute >= sunset);
  const prev = useRef(plan);
  const [pulse, setPulse] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    localStorage.setItem(NIGHT_KEY, night);
  }, [night]);

  useEffect(() => {
    const id = window.setInterval(() => setMinute(easternMinutes()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.night = nightOn ? "on" : "off";
    const theme = document.querySelector('meta[name="theme-color"]');
    theme?.setAttribute("content", nightOn ? "#000000" : "#0E0B0A");
  }, [nightOn]);

  useEffect(() => {
    const before = prev.current;
    prev.current = plan;
    if (before === plan) return;
    const changed = new Set<string>();
    for (const id of DAY_ORDER) {
      const a = dayById(before, id);
      const b = dayById(plan, id);
      if (Math.abs(a.driveMinutes.likely - b.driveMinutes.likely) >= 0.5 || dayTone(a) !== dayTone(b) || a.toName !== b.toName) {
        changed.add(id);
      }
    }
    if (changed.size === 0) return;
    setPulse(changed);
    const timer = window.setTimeout(() => setPulse(new Set()), 240);
    return () => window.clearTimeout(timer);
  }, [plan]);

  function openDay(id: DayId) {
    setFocus(id);
    setTab("today");
  }

  const showSplit = landscape && (tab === "today" || tab === "decide");
  const focusDay = dayById(plan, focus);

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <main id="main" className="app-main">
        <p className="sr-only" aria-live="polite">
          {focusDay.weekday} is {dayTone(focusDay) === "ok" ? "clear" : dayTone(focusDay) === "warn" ? "watch" : "no-go"}.
        </p>
        {showSplit ? (
          <div className="split">
            <TodayView input={input} plan={plan} focus={focus} pulse={pulse} onInput={setInput} heading="h1" />
            <DecideView input={input} plan={plan} focus={focus} pulse={pulse} onInput={setInput} onFocus={setFocus} heading="h2" />
          </div>
        ) : (
          <>
            {tab === "mission" && <MissionView plan={plan} focus={focus} pulse={pulse} onOpen={openDay} />}
            {tab === "today" && <TodayView input={input} plan={plan} focus={focus} pulse={pulse} onInput={setInput} />}
            {tab === "decide" && <DecideView input={input} plan={plan} focus={focus} pulse={pulse} onInput={setInput} onFocus={setFocus} />}
            {tab === "settings" && <SettingsView input={input} night={night} onInput={setInput} onNight={setNight} onReset={reset} />}
          </>
        )}
      </main>
      <nav className="tabs" role="tablist" aria-label="Sections">
        <TabButton id="mission" current={tab} landscape={showSplit} onSelect={setTab} icon={<RoverMark size={18} />} label="Mission" />
        <TabButton id="today" current={tab} landscape={showSplit} onSelect={setTab} icon={<Icon name="sun" size={18} />} label="Today" />
        <TabButton id="decide" current={tab} landscape={showSplit} onSelect={setTab} icon={<Icon name="flag" size={18} />} label="Decide" />
        <TabButton id="settings" current={tab} landscape={showSplit} onSelect={setTab} icon={<Icon name="moon" size={18} />} label="Settings" />
      </nav>
    </>
  );
}

function TabButton({
  id,
  current,
  onSelect,
  icon,
  label,
}: {
  id: Tab;
  current: Tab;
  landscape: boolean;
  onSelect: (tab: Tab) => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button type="button" className="tab" role="tab" id={`tab-${id}`} aria-selected={current === id} aria-controls={`panel-${id}`} onClick={() => onSelect(id)}>
      {icon}
      {label}
    </button>
  );
}
