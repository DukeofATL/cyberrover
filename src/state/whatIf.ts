import { useEffect, useState } from "react";
import type { ChoiceDayId, DayId, PlanInput } from "../engine";
import { parseInput } from "./useTripState";

const WHAT_IF_KEY = "cyberrover-whatif-v1";
const SHARE_PARAM = "picks";

/** The choice days, and the drive day each one ends. */
export const CHOICE_DAYS: ChoiceDayId[] = ["WED", "THU", "MON", "TUE"];

function readStored(): PlanInput | null {
  try {
    const raw = localStorage.getItem(WHAT_IF_KEY);
    return raw ? parseInput(JSON.parse(raw) as Partial<PlanInput>) : null;
  } catch {
    return null;
  }
}

/** The sandbox plan. It lives on this phone until it becomes the plan or is dropped. */
export function useWhatIfState() {
  const [whatIf, setWhatIf] = useState<PlanInput | null>(readStored);
  useEffect(() => {
    try {
      if (whatIf) localStorage.setItem(WHAT_IF_KEY, JSON.stringify(whatIf));
      else localStorage.removeItem(WHAT_IF_KEY);
    } catch {
      /* private mode: the sandbox still works for this session */
    }
  }, [whatIf]);
  return { whatIf, setWhatIf };
}

/**
 * Days already driven can't change, so the sandbox keeps the plan's picks and
 * departures for them. Everything else is the sandbox's own.
 */
export function lockDriven(sandbox: PlanInput, plan: PlanInput, driven: ReadonlySet<DayId>): PlanInput {
  if (driven.size === 0) return sandbox;
  const selections = { ...sandbox.selections };
  for (const day of CHOICE_DAYS) if (driven.has(day)) selections[day] = plan.selections[day];
  const departures = { ...sandbox.departures };
  for (const day of driven) departures[day] = plan.departures[day];
  const startSocWednesday = driven.has("WED") ? plan.startSocWednesday : sandbox.startSocWednesday;
  const workWindow = driven.has("THU") ? plan.workWindow : sandbox.workWindow;
  return { ...sandbox, selections, departures, startSocWednesday, workWindow };
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(code: string): string {
  const bin = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Only the choices travel in a link, never anything about the truck or the family. */
export function shareCode(input: PlanInput): string {
  const { selections, departures, scenario, startSocWednesday, morningSoc, route, workWindow } = input;
  return toBase64Url(JSON.stringify({ selections, departures, scenario, startSocWednesday, morningSoc, route, workWindow }));
}

export function shareUrl(input: PlanInput, base: string): string {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  url.searchParams.set(SHARE_PARAM, shareCode(input));
  return url.toString();
}

export function readShareCode(code: string): PlanInput | null {
  try {
    if (!/^[A-Za-z0-9_-]{1,2000}$/.test(code)) return null;
    const parsed: unknown = JSON.parse(fromBase64Url(code));
    if (!parsed || typeof parsed !== "object") return null;
    return parseInput(parsed as Partial<PlanInput>);
  } catch {
    return null;
  }
}

/** Picks shared from another phone arrive in the address. Read them once and take them out of it. */
export function takeSharedPicks(): PlanInput | null {
  try {
    const url = new URL(window.location.href);
    const code = url.searchParams.get(SHARE_PARAM);
    if (!code) return null;
    url.searchParams.delete(SHARE_PARAM);
    window.history.replaceState(null, "", url.toString());
    return readShareCode(code);
  } catch {
    return null;
  }
}

export function samePlan(a: PlanInput, b: PlanInput): boolean {
  return shareCode(a) === shareCode(b);
}
