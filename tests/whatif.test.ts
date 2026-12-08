import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip, withChoice } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { lockDriven, readShareCode, samePlan, shareCode, shareUrl } from "../src/state/whatIf";
import { dayNotes, shiftWords } from "../src/ui/WhatIf";

describe("what-if", () => {
  it("keeps the plan's picks for days already driven", () => {
    const sandbox = withChoice(withChoice(APP_DEFAULTS, "WED", "C"), "MON", "B");
    const locked = lockDriven(sandbox, APP_DEFAULTS, new Set(["WED", "THU", "FRI"] as const));
    expect(locked.selections.WED).toBe(APP_DEFAULTS.selections.WED);
    expect(locked.selections.MON).toBe("B");
    expect(lockDriven(sandbox, APP_DEFAULTS, new Set()).selections.WED).toBe("C");
  });

  it("round-trips picks through a share link and carries nothing else", () => {
    const sandbox = { ...withChoice(APP_DEFAULTS, "THU", "C"), morningSoc: 0.8, route: "I95" as const };
    const back = readShareCode(shareCode(sandbox))!;
    expect(samePlan(back, sandbox)).toBe(true);
    const url = new URL(shareUrl(sandbox, "https://dukeofatl.github.io/cyberrover/?v=abc#x"));
    expect([...url.searchParams.keys()]).toEqual(["picks"]);
    expect(url.hash).toBe("");
    expect(readShareCode("not base64 !")).toBeNull();
  });

  it("says how far a time moved in words", () => {
    expect(shiftWords(1)).toBe("same as plan");
    expect(shiftWords(25)).toBe("25 min later");
    expect(shiftWords(-70)).toBe("1 h 10 min earlier");
    expect(shiftWords(120)).toBe("2 h later");
  });

  it("puts Friday's 7 PM deadline and Thursday's LIVE start first", () => {
    const plan = planTrip(APP_DEFAULTS);
    expect(dayNotes(daySchedule(plan, APP_DEFAULTS, "FRI"), APP_DEFAULTS)[0].text).toMatch(/Bethany/);
    expect(dayNotes(daySchedule(plan, APP_DEFAULTS, "THU"), APP_DEFAULTS)[0].text).toMatch(/^Florence .* LIVE/);
  });

  it("shows a later Wednesday stop pushing Thursday and Friday", () => {
    const late = { ...APP_DEFAULTS, departures: { ...APP_DEFAULTS.departures, WED: "21:00" } };
    const thu = planTrip(late).days.find((d) => d.id === "THU")!;
    expect(thu.pushedByRest).toBe(true);
  });
});
