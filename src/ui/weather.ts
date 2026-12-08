import { COLD_DAYS_DEFAULT, type PlanInput } from "../engine";

/** The three weather cases: normal all trip, cold on Friday and Monday only, or cold all trip. */
export type WeatherCase = "NORMAL" | "NORTH" | "COLD";

export function weatherCase(input: Pick<PlanInput, "scenario" | "coldDays">): WeatherCase {
  if (input.scenario === "COLD") return "COLD";
  return (input.coldDays ?? COLD_DAYS_DEFAULT).length > 0 ? "NORTH" : "NORMAL";
}

export function weatherPatch(which: WeatherCase): Pick<PlanInput, "scenario" | "coldDays"> {
  if (which === "COLD") return { scenario: "COLD", coldDays: [...COLD_DAYS_DEFAULT] };
  if (which === "NORTH") return { scenario: "BASE", coldDays: [...COLD_DAYS_DEFAULT] };
  return { scenario: "BASE", coldDays: [] };
}

export const WEATHER_WORDS: Record<WeatherCase, string> = {
  NORMAL: "normal weather",
  NORTH: "cold Fri and Mon",
  COLD: "cold all trip",
};
