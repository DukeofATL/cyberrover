import { useEffect, useState } from "react";
import { APP_DEFAULTS, COLD_DAYS_DEFAULT, DAY_ORDER, type DayId, type Letter, type PlanInput, type ScenarioId } from "../engine";

const STORAGE_KEY = "cyberrover-trip-v2";
const HOTEL_FULL_KEY = "cyberrover-hotel-full";

function isLetter(value: unknown): value is Letter {
  return value === "A" || value === "B" || value === "C";
}

function isClock(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

const LIVE_SHORT_KEY = "cyberrover-live-santee-v1";
const LIVE_130_KEY = "cyberrover-live-130-v1";
const THU_PUSH_KEY = "cyberrover-thu-push-v1";
const HOME_EARLY_KEY = "cyberrover-home-early-v1";
const ABERDEEN_AM_KEY = "cyberrover-aberdeen-am-v1";
const SUNDAY_EIGHT_KEY = "cyberrover-sunday-8am-v1";
const SUNDAY_830_KEY = "cyberrover-sunday-830-v1";
const SUNDAY_SPLIT_KEY = "rover.sundaySplit.v1";
const SUNDAY_730_KEY = "rover.sunday730.v1";

function load(): PlanInput {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return APP_DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<PlanInput>;
    // Dec 8: hotels now charge to 100%. A phone still on the old 90% default moves up once.
    if (localStorage.getItem(HOTEL_FULL_KEY) !== "done") {
      if (parsed.morningSoc === 0.9) parsed.morningSoc = 1;
      localStorage.setItem(HOTEL_FULL_KEY, "done");
    }
    // Dec 17: LIVE moved to Santee and runs about 30 minutes. A phone still on the old 1:00 to 3:00 window moves once.
    if (localStorage.getItem(LIVE_SHORT_KEY) !== "done") {
      if (parsed.workWindow?.start === "13:00" && parsed.workWindow?.end === "15:00") parsed.workWindow = { start: "13:00", end: "13:30" };
      localStorage.setItem(LIVE_SHORT_KEY, "done");
    }
    // Dec 17, 9:47 AM: Nate set Thursday as in place by 12:45, LIVE at 1:00, rolling at 1:30. Applied once to every phone.
    if (localStorage.getItem(LIVE_130_KEY) !== "done") {
      parsed.workWindow = { start: "13:00", end: "13:30" };
      localStorage.setItem(LIVE_130_KEY, "done");
    }
    // Dec 17, 6:29 PM: Thursday's options became Newark DE (A), Columbia MD (B) and Colonial Heights (C). Nate leaned B.
    if (localStorage.getItem(THU_PUSH_KEY) !== "done") {
      parsed.selections = { ...APP_DEFAULTS.selections, ...(parsed.selections ?? {}), THU: "B" };
      localStorage.setItem(THU_PUSH_KEY, "done");
    }
    // Dec 26, 8:58 PM: leaving Bethany now. About four hours tonight, ten to eleven Sunday with a 90-minute halftime,
    // five to six Monday. Saturday 9:00 PM to Newark DE, Sunday to Pooler, home Monday.
    if (localStorage.getItem(HOME_EARLY_KEY) !== "done") {
      parsed.departures = { ...APP_DEFAULTS.departures, ...(parsed.departures ?? {}), MON: "21:00", TUE: "08:30", WEDR: "08:30" };
      parsed.selections = { ...APP_DEFAULTS.selections, ...(parsed.selections ?? {}), MON: "B", TUE: "B" };
      parsed.halftime = { TUE: 90 };
      localStorage.setItem(HOME_EARLY_KEY, "done");
    }
    // Dec 26, 9:28 PM: Nate picked Aberdeen (A) tonight. Sunday leaves the hotel at 7:30 AM: charge over breakfast at
    // Royal Farms. Applied once to every phone.
    if (localStorage.getItem(ABERDEEN_AM_KEY) !== "done") {
      parsed.selections = { ...APP_DEFAULTS.selections, ...(parsed.selections ?? {}), MON: "A" };
      parsed.departures = { ...APP_DEFAULTS.departures, ...(parsed.departures ?? {}), TUE: "07:30" };
      localStorage.setItem(ABERDEEN_AM_KEY, "done");
    }
    // Dec 26, 10:37 PM: Nate moved Sunday's hotel departure 30 minutes later, to 8:00 AM, and dropped the dispensary stop.
    if (localStorage.getItem(SUNDAY_EIGHT_KEY) !== "done") {
      parsed.departures = { ...APP_DEFAULTS.departures, ...(parsed.departures ?? {}), TUE: "08:00" };
      localStorage.setItem(SUNDAY_EIGHT_KEY, "done");
    }
    // Dec 26, 11:42 PM: Sunday leaves Elkton at 8:30 AM, halftime at Potomac Mills.
    if (localStorage.getItem(SUNDAY_830_KEY) !== "done") {
      parsed.departures = { ...APP_DEFAULTS.departures, ...(parsed.departures ?? {}), TUE: "08:30" };
      localStorage.setItem(SUNDAY_830_KEY, "done");
    }
    // Dec 27, 12:16 AM: Sunday's long break splits for the Carolinas rain: an hour's lunch at Potomac Mills, an hour's dinner at Florence.
    if (localStorage.getItem(SUNDAY_SPLIT_KEY) !== "done") {
      parsed.halftime = { ...(parsed.halftime ?? {}), TUE: 60 };
      localStorage.setItem(SUNDAY_SPLIT_KEY, "done");
    }
    // Dec 27, 1:08 AM: Sunday leaves at 7:30 AM with no halftime, to take the Carolinas rain mostly in daylight.
    if (localStorage.getItem(SUNDAY_730_KEY) !== "done") {
      parsed.departures = { ...APP_DEFAULTS.departures, ...(parsed.departures ?? {}), TUE: "07:30" };
      parsed.halftime = { ...(parsed.halftime ?? {}), TUE: 0 };
      localStorage.setItem(SUNDAY_730_KEY, "done");
    }
    return parseInput(parsed);
  } catch {
    return APP_DEFAULTS;
  }
}

/** Checks every field of a stored or shared plan, falling back to the defaults for anything missing or out of range. */
export function parseInput(parsed: Partial<PlanInput>): PlanInput {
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
    coldDays: Array.isArray(parsed.coldDays)
      ? (parsed.coldDays as unknown[]).filter((day): day is DayId => typeof day === "string" && (DAY_ORDER as string[]).includes(day))
      : [...COLD_DAYS_DEFAULT],
    startSocWednesday: Number.isFinite(start) ? Math.min(1, Math.max(0.5, start)) : 1,
    morningSoc: Number.isFinite(morning) ? Math.min(1, Math.max(0.5, morning)) : 1,
    florenceMinutes: Number.isFinite(florence) ? Math.min(180, Math.max(30, florence)) : 90,
    route: parsed.route === "I95" ? "I95" : "BYPASS",
    model: parsed.model === "WORKBOOK" ? "WORKBOOK" : "ROVER",
    workWindow:
      isClock(parsed.workWindow?.start) && isClock(parsed.workWindow?.end)
        ? { start: parsed.workWindow.start, end: parsed.workWindow.end }
        : { ...APP_DEFAULTS.workWindow! },
    halftime:
      parsed.halftime && typeof parsed.halftime === "object"
        ? Object.fromEntries(
            Object.entries(parsed.halftime).filter(([day, min]) => (DAY_ORDER as string[]).includes(day) && typeof min === "number" && min >= 0 && min <= 240),
          )
        : { ...APP_DEFAULTS.halftime },
  };
}

export function useTripState() {
  const [input, setInput] = useState<PlanInput>(load);
  const [focus, setFocus] = useState<DayId>("WED");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(input));
    } catch {
      /* private mode or full storage: choices still work for this session */
    }
    setReady(true);
  }, [input]);

  return { input, setInput, focus, setFocus, ready, reset: () => setInput(APP_DEFAULTS) };
}
