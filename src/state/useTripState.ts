import { useEffect, useState } from "react";
import { APP_DEFAULTS, type DayId, type Letter, type PlanInput, type ScenarioId } from "../engine";

const STORAGE_KEY = "cybertruck-trip-v1";

function isLetter(value: unknown): value is Letter {
  return value === "A" || value === "B" || value === "C";
}

function isClock(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function load(): PlanInput {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return APP_DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<PlanInput>;
    const selections = { ...APP_DEFAULTS.selections };
    for (const day of ["WED", "THU", "MON", "TUE"] as const) {
      const letter = parsed.selections?.[day];
      if (isLetter(letter)) selections[day] = letter;
    }
    const departures = { ...APP_DEFAULTS.departures };
    for (const day of Object.keys(departures) as DayId[]) {
      const clock = parsed.departures?.[day];
      if (isClock(clock)) departures[day] = clock;
    }
    const scenario: ScenarioId = parsed.scenario === "COLD" ? "COLD" : "BASE";
    const start = Number(parsed.startSocWednesday);
    const morning = Number(parsed.morningSoc);
    const florence = Number(parsed.florenceMinutes);
    return {
      selections,
      departures,
      scenario,
      startSocWednesday: Number.isFinite(start) ? Math.min(1, Math.max(0.5, start)) : 1,
      morningSoc: Number.isFinite(morning) ? Math.min(1, Math.max(0.5, morning)) : 0.9,
      florenceMinutes: Number.isFinite(florence) ? Math.min(180, Math.max(30, florence)) : 90,
    };
  } catch {
    return APP_DEFAULTS;
  }
}

export function useTripState() {
  const [input, setInput] = useState<PlanInput>(load);
  const [focus, setFocus] = useState<DayId>("WED");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(input));
    setReady(true);
  }, [input]);

  return { input, setInput, focus, setFocus, ready, reset: () => setInput(APP_DEFAULTS) };
}
