import { useMemo } from "react";
import { dayById, dayTone, planTrip, type DayId } from "./engine";
import { useTripState } from "./state/useTripState";
import { Controls } from "./components/Controls";
import { Dashboard } from "./components/Dashboard";
import { DayCard } from "./components/DayCard";
import { TripStrip } from "./components/TripStrip";

export function App() {
  const { input, setInput, focus, setFocus, ready, reset } = useTripState();
  const plan = useMemo(() => planTrip(input), [input]);
  const focusDay = dayById(plan, focus);
  const tone = dayTone(focusDay);

  function jump(id: DayId) {
    setFocus(id);
    requestAnimationFrame(() => {
      document.getElementById("day-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  return (
    <main>
      <header className="top">
        <p className="eyebrow">Deerfield Beach → Bethany</p>
        <h1>CyberRover</h1>
        <p className="fine">Dec 16–18 north · Dec 28–30 home · Eastern</p>
        <p className="saved">{ready ? "Saved on this phone · works offline" : "Works offline"}</p>
      </header>
      <TripStrip plan={plan} focus={focus} onFocus={jump} />
      <p className="sr-only" aria-live="polite">
        {focusDay.weekday} is {tone === "ok" ? "clear" : tone === "warn" ? "a watch" : "over the limit"}.{" "}
        {focusDay.flags.map((flag) => flag.consequence).join(" ")}
      </p>
      <Controls input={input} onChange={setInput} />
      <DayCard input={input} plan={plan} focus={focus} onInput={setInput} />
      <Dashboard plan={plan} onJump={jump} />
      <button type="button" className="reset" onClick={reset}>
        Reset to recommended: Wed A, Thu B, Mon Colonial Heights, Tue Pooler
      </button>
    </main>
  );
}
