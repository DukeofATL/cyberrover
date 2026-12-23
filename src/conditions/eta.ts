import type { EtaSource } from "./types";

export interface MinutePick {
  minutes: number;
  source: EtaSource;
}

/**
 * Manual minutes win, then a live TomTom duration, then the workbook planning minutes.
 * Non-positive numbers are ignored so a blank override falls through.
 */
export function pickMinutes(args: { planned: number; live?: number; manual?: number }): MinutePick {
  if (args.manual != null && Number.isFinite(args.manual) && args.manual > 0) {
    return { minutes: args.manual, source: "manual" };
  }
  if (args.live != null && Number.isFinite(args.live) && args.live > 0) {
    return { minutes: args.live, source: "live" };
  }
  return { minutes: args.planned, source: "planned" };
}

export function setManualEta(current: Record<string, number>, legId: string, minutes: number | null): Record<string, number> {
  const next = { ...current };
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) delete next[legId];
  else next[legId] = minutes;
  return next;
}
