/** America/New_York clocks. The trip's absolute minutes start at midnight Dec 16, 2026. */

export const TIME_ZONE = "America/New_York";
const TRIP_YEAR = 2026;
const TRIP_MONTH = 12;
const TRIP_DAY = 16;

// Building an Intl formatter is slow on phones, and these run on every render, so each zone's is built once.
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();
function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = FORMATTERS.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    FORMATTERS.set(timeZone, fmt);
  }
  return fmt;
}

export function timeZoneOffsetMinutes(instant: Date, timeZone = TIME_ZONE): number {
  const fmt = zoneFormatter(timeZone);
  const parts = Object.fromEntries(fmt.formatToParts(instant).map((part) => [part.type, part.value]));
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUTC - instant.getTime()) / 60000);
}

/** A wall-clock time in America/New_York as an absolute instant. */
export function zonedTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = TIME_ZONE,
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset = timeZoneOffsetMinutes(new Date(utcGuess), timeZone);
  let instant = new Date(utcGuess - offset * 60000);
  const offset2 = timeZoneOffsetMinutes(instant, timeZone);
  if (offset2 !== offset) instant = new Date(utcGuess - offset2 * 60000);
  return instant;
}

export function formatOffsetISO(instant: Date, timeZone = TIME_ZONE): string {
  const fmt = zoneFormatter(timeZone);
  const parts = Object.fromEntries(fmt.formatToParts(instant).map((part) => [part.type, part.value]));
  const hour = parts.hour === "24" ? "00" : parts.hour;
  const offset = timeZoneOffsetMinutes(instant, timeZone);
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}${sign}${hh}:${mm}`;
}

/** `YYYY-MM-DDTHH:00` in America/New_York. Open-Meteo labels the top of each hour. */
export function zonedHourKey(instant: Date, timeZone = TIME_ZONE): string {
  return `${formatOffsetISO(instant, timeZone).slice(0, 13)}:00`;
}

export function zonedDayKey(instant: Date, timeZone = TIME_ZONE): string {
  return formatOffsetISO(instant, timeZone).slice(0, 10);
}

const tripMidnight = zonedTime(TRIP_YEAR, TRIP_MONTH, TRIP_DAY, 0, 0);

/** Engine absolute minutes (midnight Dec 16 Eastern = 0) to an instant. */
export function tripInstant(absMinutes: number): Date {
  return new Date(tripMidnight.getTime() + absMinutes * 60_000);
}

export function addCalendarDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}

/** An instant to engine absolute minutes (midnight Dec 16 Eastern = 0). */
export function tripAbs(instant: Date): number {
  return (instant.getTime() - tripMidnight.getTime()) / 60_000;
}
