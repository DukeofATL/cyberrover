import { planTrip, type PlanInput, type TripPlan } from "../engine";
import { pickMinutes } from "./eta";
import type { LegWeatherEffect } from "./corridor";

export interface LiveLegDuration {
  legId: string;
  /** Likely drive minutes after a manual override and weather padding. */
  minutes: number;
  /** mi/kWh when cold weather should replace the scenario efficiency. */
  efficiency?: number;
}

/**
 * Re-run the same planner the app uses.
 * Live minutes move arrivals, the Thursday rest push, and the 8.5-hour flags.
 * A lower mi/kWh moves charge stops and arrival state of charge.
 */
export function resolveLivePlan(input: PlanInput, legs: LiveLegDuration[]): TripPlan {
  const legMinutes: Record<string, number> = { ...(input.legMinutes ?? {}) };
  const legEfficiency: Record<string, number> = { ...(input.legEfficiency ?? {}) };
  for (const leg of legs) {
    if (Number.isFinite(leg.minutes) && leg.minutes > 0) legMinutes[leg.legId] = leg.minutes;
    if (leg.efficiency != null && Number.isFinite(leg.efficiency) && leg.efficiency > 0) {
      legEfficiency[leg.legId] = leg.efficiency;
    }
  }
  return planTrip({
    ...input,
    legMinutes: Object.keys(legMinutes).length > 0 ? legMinutes : undefined,
    legEfficiency: Object.keys(legEfficiency).length > 0 ? legEfficiency : undefined,
  });
}

export interface AdjustmentInput {
  legId: string;
  plannedMinutes: number;
  liveMinutes?: number;
  manualMinutes?: number;
  effect?: LegWeatherEffect;
}

/**
 * Manual minutes are used as typed.
 * Live and planned minutes pick up the corridor padding (heavy rain / snow / ice).
 * Cold efficiency is applied either way.
 */
export function composeAdjustments(rows: AdjustmentInput[]): LiveLegDuration[] {
  return rows.map((row) => {
    const picked = pickMinutes({
      planned: row.plannedMinutes,
      live: row.liveMinutes,
      manual: row.manualMinutes,
    });
    const padding = picked.source === "manual" ? 0 : (row.effect?.padding ?? 0);
    return {
      legId: row.legId,
      minutes: picked.minutes * (1 + padding),
      efficiency: row.effect?.efficiency,
    };
  });
}
