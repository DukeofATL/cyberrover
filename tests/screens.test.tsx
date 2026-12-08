// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import App from "../src/App";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { lowestWords, socPct, townOf } from "../src/ui/BatteryRoute";

function click(el: Element | null | undefined) {
  if (!el) throw new Error("missing element");
  act(() => {
    (el as HTMLElement).click();
  });
}

function byText(root: ParentNode, selector: string, text: string): Element | undefined {
  return Array.from(root.querySelectorAll(selector)).find((el) => el.textContent?.trim().startsWith(text));
}

describe("every screen renders on every day", () => {
  it("walks the tabs, sheets and drive mode", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    const el = document.createElement("div");
    document.body.appendChild(el);
    const errors: string[] = [];
    const origError = console.error;
    console.error = (...a: unknown[]) => errors.push(String(a[0]));
    await act(async () => {
      createRoot(el).render(<App />);
    });
    const days = Array.from(el.querySelectorAll(".sols .sol"));
    expect(days).toHaveLength(6);
    for (const day of days) {
      click(day);
      click(byText(el, ".tabs .tab", "TODAY"));
      expect(el.textContent).toContain("Battery along the route");
      expect(el.querySelector(".eta-big .t")?.textContent).toMatch(/^\d{1,2}:\d{2}$/);
      click(byText(el, ".tabs .tab", "TRAVERSE"));
      expect(el.querySelectorAll(".map-card").length).toBeGreaterThan(2);
      click(byText(el, ".toggle button", "Whole trip"));
      expect(el.textContent).toContain("CHARGE STOPS");
      click(byText(el, ".toggle button", "Day"));
      click(byText(el, ".tabs .tab", "OPTIONS"));
      expect(el.textContent).toContain("Trip odds: every day stays under 8.5 h");
      click(byText(el, ".tabs .tab", "LOG"));
      expect(el.textContent).toContain("LIKELY NEXT");
    }

    // Options: a tap selects, and only the confirm button commits.
    click(byText(el, ".tabs .tab", "OPTIONS"));
    const before = el.querySelector(".opt.picked .name")?.textContent;
    const other = Array.from(el.querySelectorAll(".opt-day")[0].querySelectorAll(".opt")).find((b) => !b.classList.contains("picked"));
    click(other);
    expect(el.querySelector(".opt.picked .name")?.textContent).toBe(before);
    expect(el.querySelector(".confirm-bar")).not.toBeNull();
    click(byText(el, ".confirm-bar button", "Keep"));
    expect(el.querySelector(".confirm-bar")).toBeNull();
    // With no live traffic loaded, nothing claims to be live.
    expect(el.textContent).not.toContain("Live ETA");
    // Wednesday's B and C end too far south for Thursday's 1 PM LIVE, and say so; A doesn't.
    const wedRows = Array.from(el.querySelector('[aria-label="Where Wednesday ends"]')!.querySelectorAll(".opt"));
    expect(wedRows.map((row) => row.querySelector(".opt-tag")?.textContent?.trim() ?? null)).toEqual([null, "Misses LIVE", "Misses LIVE"]);

    // Log: a tap logs, shows Undo, and Undo removes it.
    click(byText(el, ".tabs .tab", "LOG"));
    click(el.querySelector(".ev.fam"));
    expect(el.querySelector(".toast")?.textContent).toContain("Brody fed logged");
    expect(el.querySelectorAll(".entry")).toHaveLength(1);
    click(el.querySelector(".toast .undo"));
    expect(el.querySelectorAll(".entry")).toHaveLength(0);

    // Pre-Rove and Settings sheets, then Drive mode.
    click(byText(el, ".tabs .tab", "TODAY"));
    click(byText(el, ".round", "Pre-Rove"));
    expect(el.querySelector(".sheet")?.textContent).toContain("of 5 done");
    click(el.querySelector(".check .box"));
    expect(el.querySelector(".progress .count")?.textContent).toContain("1of 5 done");
    click(byText(el, ".sheet .btn", "Done"));
    click(el.querySelector('[aria-label="Settings"]'));
    expect(el.querySelector(".sheet")?.textContent).toContain("Departures");
    expect(el.querySelector(".sheet")?.textContent).toContain("Locked");
    click(el.querySelector('.sheet [aria-label="Close"]'));
    click(byText(el, ".round", "Drive"));
    expect(el.querySelector(".drive")?.textContent).toContain("Plugged in");
    expect(el.querySelector(".drive")?.textContent).toContain("Brody fed");
    click(el.querySelector('[aria-label="Leave drive mode"]'));
    expect(el.querySelector(".drive")).toBeNull();

    // Night mode still flips the theme.
    click(el.querySelector('[aria-label="Night mode"]'));
    expect(document.documentElement.dataset.night).toBe("on");

    console.error = origError;
    expect(errors.filter((e) => /Warning|Error|unique "key"/i.test(e))).toEqual([]);
  }, 60_000);
});

describe("screen words", () => {
  it("names overnight towns plainly", () => {
    expect(townOf("Hampton Inn Emporia VA")).toBe("Emporia");
    expect(townOf("Tru by Hilton Jacksonville Airport I-95")).toBe("Jacksonville");
    expect(townOf("Hampton Inn Petersburg–Southpark Mall (Colonial Heights VA)")).toBe("Colonial Heights");
    expect(townOf("Bethany CT")).toBe("Bethany");
    expect(townOf("Home")).toBe("Home");
  });

  it("shows a decimal only where rounding would hide a line", () => {
    expect(socPct(0.153, [0.2, 0.1])).toBe("15%");
    expect(socPct(0.0994, [0.2, 0.1])).toBe("9.9%");
    expect(socPct(0.1004, [0.2, 0.1])).toBe("10.0%");
    expect(socPct(0.8)).toBe("80%");
  });

  it("says where the lowest charge sits against the buffer and floor", () => {
    const plan = planTrip(APP_DEFAULTS);
    expect(lowestWords(daySchedule(plan, APP_DEFAULTS, "WED"))).toBe("Lowest 20% at the hotel, above the 20% buffer.");
    const ninety = { ...APP_DEFAULTS, morningSoc: 0.9 };
    expect(lowestWords(daySchedule(planTrip(ninety), ninety, "WEDR"))).toBe("Lowest 12% at Daytona Beach, under the 20% buffer and above the 10% floor.");
  });
});

describe("what-if on Traverse", () => {
  it("tries picks without touching the plan, then makes them the plan and undoes it", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    const el = document.createElement("div");
    document.body.appendChild(el);
    await act(async () => {
      createRoot(el).render(<App />);
    });
    click(byText(el, ".tabs .tab", "TRAVERSE"));
    click(el.querySelector(".wi-start"));
    expect(el.querySelector(".wi")).not.toBeNull();
    expect(el.querySelector(".trv.sandbox")).not.toBeNull();
    expect(byText(el, ".wi-days .btn", "Same as your plan")).toBeTruthy();
    const wedRow = el.querySelectorAll(".wi-pick")[0];
    click(byText(wedRow, "button", "Daytona"));
    expect(el.textContent).toContain("BETHANY FRI");
    expect(el.querySelector(".wi-day .wi-shift")?.textContent).toMatch(/earlier|later|same/);
    // The plan is untouched until the button.
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.WED).toBe("A");
    click(byText(el, ".wi-days .btn", "Make this the plan"));
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.WED).toBe("C");
    expect(el.textContent).toContain("These picks are now the plan.");
    click(byText(el, ".wi-done .btn", "Undo"));
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.WED).toBe("A");
    // Back to plan drops the sandbox.
    click(el.querySelector(".wi-start"));
    click(byText(el, ".wi-days .btn", "Back to plan"));
    expect(el.querySelector(".wi")).toBeNull();
    expect(localStorage.getItem("cyberrover-whatif-v1")).toBeNull();
  });
});
