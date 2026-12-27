import type { DayId, TimeRange } from "./model";

const WEEKDAY: Record<DayId, string> = {
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  MON: "Monday",
  TUE: "Tuesday",
  WEDR: "Wednesday",
};

export function weekdayName(id: DayId): string {
  return WEEKDAY[id];
}

/** Floor to the displayed minute, matching the workbook's clock text. */
export function formatClock(absMinutes: number): string {
  const clock = ((absMinutes % 1440) + 1440) % 1440;
  const total = Math.floor(clock + 1e-6);
  const minutes = total % 60;
  let hours = Math.floor(total / 60) % 24;
  const suffix = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

export function formatClockRange(range: TimeRange): string {
  const best = formatClock(range.best);
  const worst = formatClock(range.worst);
  const likely = formatClock(range.likely);
  if (best === worst) return likely;
  return `${best}–${worst} · likely ${likely}`;
}

export function formatDuration(minutes: number): string {
  const rounded = Math.round(Math.abs(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

export function formatDurationRange(range: TimeRange): string {
  return `${formatDuration(range.best)}–${formatDuration(range.worst)} · likely ${formatDuration(range.likely)}`;
}

/** Hours to one decimal everywhere ("8.6"). Which side of 8.5 a day falls is shown by its color and glyph, not extra digits. */
export function formatHours(hours: number): string {
  return (Math.round(hours * 10) / 10).toFixed(1);
}

/** Hours with the unit, as shown in the app: "8.6 h". */
export function formatHoursUnit(hours: number): string {
  return `${formatHours(hours)} h`;
}

export function formatSignedMiles(miles: number): string {
  const rounded = Math.round(miles * 10) / 10;
  const body = Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1);
  if (rounded > 0) return `+${body} mi`;
  if (rounded < 0) return `${body} mi`;
  return "+0 mi";
}

export function formatSignedMinutes(minutes: number): string {
  if (Math.abs(minutes) < 0.5) return "+0:00";
  const sign = minutes > 0 ? "+" : "−";
  return `${sign}${formatDuration(minutes)}`;
}

export function formatPercent(soc: number): string {
  return `${Math.round(soc * 100)}%`;
}
