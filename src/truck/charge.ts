import { PACK_KWH, SCENARIOS, SOC_TARGET } from "../engine/model";
import type { ScenarioId } from "../engine";
import type { DaySchedule, ScheduleStop } from "../rover/schedule";
import type { TruckReading } from "./client";

/** How old a reading can be and still count as the truck's charge or position now. */
export const FRESH_MS = 10 * 60_000;

export function freshReading(reading: TruckReading | null, now = Date.now()): reading is TruckReading {
  return !!reading && reading.at != null && now - reading.at < FRESH_MS && reading.soc != null;
}

export interface ChargeAhead {
  stop: ScheduleStop;
  milesToGo: number;
  /** Estimated charge on arrival, 0 to 100. */
  arrivePct: number;
  /** What the plan expects on arrival, 0 to 100. */
  planPct: number;
}

/**
 * The truck's charge on arrival at the next charge stop, using Rover's own efficiency for the scenario,
 * which runs lower than Tesla's rated range at highway speed.
 */
export function chargeAhead(schedule: DaySchedule, atMile: number, socPct: number, scenario: ScenarioId): ChargeAhead | null {
  const stop = schedule.stops.find((s) => (s.kind === "charge" || s.kind === "work") && s.mile > atMile + 1);
  if (!stop) return null;
  const milesToGo = stop.mile - atMile;
  const eff = SCENARIOS[scenario].eff;
  const arrivePct = socPct - (milesToGo / eff / PACK_KWH) * 100;
  return { stop, milesToGo, arrivePct: Math.round(arrivePct), planPct: Math.round(SOC_TARGET * 100) };
}

/** One line for the truck, like "64% · 201 mi rated · charging 150 kW, 22 min to 80%". */
export function truckLine(r: TruckReading): string {
  const { head, state } = truckParts(r);
  return [head, state].filter(Boolean).join(" · ");
}

/** The reading in two pieces: charge and range ("64% · 201 mi rated"), then what the truck is doing. */
export function truckParts(r: TruckReading): { head: string; state: string } {
  const parts: string[] = [];
  if (r.soc != null) parts.push(`${Math.round(r.soc)}%`);
  if (r.rangeMi != null) parts.push(`${Math.round(r.rangeMi)} mi rated`);
  if (r.charging === "Charging") {
    const kw = r.chargerKw ? `charging ${Math.round(r.chargerKw)} kW` : "charging";
    const left = r.minutesToLimit && r.chargeLimit ? `, ${durationWords(r.minutesToLimit)} to ${r.chargeLimit}%` : "";
    parts.push(kw + left);
  } else if (r.shift && r.shift !== "P" && r.speedMph != null) {
    parts.push(`${Math.round(r.speedMph)} mph`);
  } else if (r.state === "asleep") {
    parts.push("asleep");
  } else {
    parts.push("parked");
  }
  const state = parts.pop() ?? "";
  return { head: parts.join(" · "), state };
}

/** "22 min", "about 3 hr", "about 21 hr". */
export function durationWords(minutes: number): string {
  if (minutes < 90) return `${Math.round(minutes)} min`;
  return `about ${Math.round(minutes / 60)} hr`;
}

export function agoWords(at: number | null, now = Date.now()): string {
  if (at == null) return "";
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} hour${h === 1 ? "" : "s"} ago`;
}
