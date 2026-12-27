// @vitest-environment jsdom
import { describe, expect, it, vi, onTestFinished } from "vitest";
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
      expect(el.textContent).toContain("How to read these");
      click(byText(el, ".tabs .tab", "LOG"));
      expect(el.textContent).toContain("LIKELY NEXT");
    }

    // Options: a tap is the pick. Each row names its hotel, Today follows, and Undo puts it back.
    click(byText(el, ".tabs .tab", "OPTIONS"));
    const wed = () => el.querySelector('[aria-label="Where Wednesday ends"]')!;
    expect(Array.from(wed().querySelectorAll(".opt .hotel")).map((h) => h.textContent)).toEqual([
      "Tru by Hilton Jacksonville Airport I-95",
      "Home2 Suites St. Augustine I-95",
      "Home2 Suites Daytona Beach Speedway",
    ]);
    click(byText(wed(), ".opt", "BSt. Augustine"));
    expect(wed().querySelector(".opt.picked .name")?.textContent).toBe("St. Augustine");
    click(byText(wed(), ".confirm-bar button", "Undo"));
    expect(wed().querySelector(".opt.picked .name")?.textContent).toBe("Jacksonville");
    expect(wed().querySelector(".confirm-bar")).toBeNull();
    click(byText(wed(), ".opt", "BSt. Augustine"));
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.WED).toBe("B");
    click(el.querySelectorAll(".sols .sol")[0]);
    click(byText(el, ".tabs .tab", "TODAY"));
    expect(el.querySelector(".hero .to")?.textContent).toBe("Arrive Home2 Suites St. Augustine I-95");
    const picks = () => el.querySelector('[aria-label="Tonight\'s hotel"]')!;
    expect(picks().querySelectorAll(".opt")).toHaveLength(3);
    expect(picks().querySelector(".opt.picked .name")?.textContent).toContain("St. Augustine");
    // Today can switch too, and undo it.
    click(byText(picks(), ".opt", "CHome2 Suites Daytona"));
    expect(el.querySelector(".hero .to")?.textContent).toBe("Arrive Home2 Suites Daytona Beach Speedway");
    click(byText(picks(), ".confirm-bar button", "Undo"));
    expect(el.querySelector(".hero .to")?.textContent).toBe("Arrive Home2 Suites St. Augustine I-95");
    click(byText(picks(), ".opt", "ATru by Hilton"));
    expect(el.querySelector(".hero .to")?.textContent).toBe("Arrive Tru by Hilton Jacksonville Airport I-95");
    click(byText(el, ".tabs .tab", "OPTIONS"));
    // With no live traffic loaded, nothing claims to be live.
    expect(el.textContent).not.toContain("Live ETA");
    // With LIVE at Santee, only Wednesday's C (Daytona) ends too far south for Thursday's 1 PM LIVE.
    const wedRows = Array.from(el.querySelector('[aria-label="Where Wednesday ends"]')!.querySelectorAll(".opt"));
    expect(wedRows.map((row) => row.querySelector(".opt-tag")?.textContent?.trim() ?? null)).toEqual([null, null, "Misses LIVE"]);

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
    // Leaving at 90% now gets a stop within reach, so the day holds the buffer.
    const ninety = { ...APP_DEFAULTS, morningSoc: 0.9 };
    expect(lowestWords(daySchedule(planTrip(ninety), ninety, "WEDR"))).toMatch(/above the 20% buffer/);
    // A slower drive than planned can still dip under it.
    const wed = daySchedule(plan, APP_DEFAULTS, "WEDR");
    const daytona = wed.stops.find((stop) => /^Daytona/.test(stop.name))!;
    const dipped = { ...wed, soc: { ...wed.soc, lowest: 0.12, lowestStopId: daytona.id } };
    expect(lowestWords(dipped)).toBe("Lowest 12% at Daytona Beach, under the 20% buffer and above the 10% floor.");
  });
});

describe("what-if on Traverse", () => {
  it("is a layer on the map: tries picks without touching the plan, then makes them the plan and undoes it", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // Before the trip, so Wednesday isn't a driven day yet and its other nights still show.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00-05:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    localStorage.clear();
    const el = document.createElement("div");
    document.body.appendChild(el);
    await act(async () => {
      createRoot(el).render(<App />);
    });
    const plan = () => JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections;
    const draft = () => JSON.parse(localStorage.getItem("cyberrover-whatif-v1") ?? "null")?.selections;
    click(el.querySelectorAll(".sols .sol")[0]);
    click(byText(el, ".tabs .tab", "TRAVERSE"));
    expect(el.querySelector(".wi-sheet")).toBeNull();
    click(el.querySelector(".wi-switch"));
    // It opens slim, so the map has the room; the grab bar pulls up the day.
    expect(el.querySelector(".wi-sheet.slim")).not.toBeNull();
    expect(el.querySelector(".trv.sandbox")).not.toBeNull();
    click(el.querySelector(".wi-grab"));
    expect(el.querySelector(".wi-sheet.half")).not.toBeNull();
    // The map sits above the sheet: the switch and the night picker are in the map panel, not under it.
    expect(el.querySelector(".trv .wi-night")).not.toBeNull();
    expect(byText(el, ".wi-sheet .btn", "Same as your plan")).toBeTruthy();
    // The two other places Wednesday could end are rings on the map.
    expect(el.querySelectorAll(".map-ring")).toHaveLength(2);
    // The sheet leads with the night being looked at: Jacksonville on the plan, then Daytona once picked.
    const lead = () => el.querySelector(".wi-nums .big-num .label")?.textContent;
    expect(lead()).toBe("JACKSONVILLE");
    expect(el.querySelector(".wi-nums .big-num .wi-shift")?.textContent).toBe("same as plan");
    click(byText(el, ".wi-night button", "CDaytona"));
    expect(lead()).toBe("DAYTONA");
    expect(el.querySelector(".wi-nums .big-num .wi-shift")?.textContent).toMatch(/earlier|later/);
    expect(el.textContent).toContain("BETHANY FRI");
    expect(el.querySelector(".wi-home")?.textContent).toContain("Wed 30");
    expect(el.querySelector(".wi-day .wi-shift")?.textContent).toMatch(/earlier|later|same/);
    // The plan is untouched until the button.
    expect(plan().WED).toBe("A");
    expect(draft().WED).toBe("C");
    // A ring ends the night there.
    const ring = Array.from(el.querySelectorAll(".map-ring")).find((b) => b.getAttribute("aria-label")?.includes("St. Augustine"));
    click(ring);
    expect(draft().WED).toBe("B");
    click(byText(el, ".wi-night button", "CDaytona"));
    // The grab bar steps the sheet: half to slim and back.
    click(el.querySelector(".wi-grab"));
    expect(el.querySelector(".wi-sheet.slim")).not.toBeNull();
    click(el.querySelector(".wi-grab"));
    expect(el.querySelector(".wi-sheet.half")).not.toBeNull();
    click(byText(el, ".wi-sheet .btn", "Make this the plan"));
    expect(plan().WED).toBe("C");
    expect(el.querySelector(".wi-sheet")).toBeNull();
    expect(el.textContent).toContain("These picks are now the plan.");
    click(byText(el, ".wi-applied .btn", "Undo"));
    expect(plan().WED).toBe("A");
    // Hiding keeps the picks; the switch shows a dot until it opens again.
    click(el.querySelector(".wi-switch"));
    click(byText(el, ".wi-night button", "CDaytona"));
    click(el.querySelector(".wi-switch"));
    expect(el.querySelector(".wi-sheet")).toBeNull();
    expect(el.querySelector(".wi-switch .dot")).not.toBeNull();
    expect(draft().WED).toBe("C");
    click(el.querySelector(".wi-switch"));
    expect(byText(el, ".wi-night button", "C")?.getAttribute("aria-pressed")).toBe("true");
    click(el.querySelector(".wi-grab"));
    // Clear drops it.
    click(byText(el, ".wi-sheet .btn", "All settings"));
    expect(el.querySelector(".wi-sheet.full")).not.toBeNull();
    click(byText(el, ".wi-sheet .btn", "Clear the what-if"));
    expect(el.querySelector(".wi-sheet")).toBeNull();
    expect(localStorage.getItem("cyberrover-whatif-v1")).toBeNull();
  });

  it("opens a pick from Options on the map without changing the plan", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // Before the trip, so Thursday's night is still open to change.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00-05:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    localStorage.clear();
    const el = document.createElement("div");
    document.body.appendChild(el);
    await act(async () => {
      createRoot(el).render(<App />);
    });
    click(byText(el, ".tabs .tab", "OPTIONS"));
    const thu = Array.from(el.querySelectorAll(".opt-day")).find((p) => p.getAttribute("aria-label") === "Where Thursday ends")!;
    click(thu.querySelector(".try-map"));
    expect(el.querySelector(".wi-sheet")).not.toBeNull();
    expect(el.querySelector(".trv.sandbox")).not.toBeNull();
    click(byText(el, ".wi-night button", "CColonial Heights"));
    expect(JSON.parse(localStorage.getItem("cyberrover-whatif-v1")!).selections.THU).toBe("C");
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.THU).not.toBe("C");
    expect(byText(el, ".wi-night button", "CColonial Heights")?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("charging stops always have food", () => {
  it("shows scouted food at Sebastian, and Maps buttons at a charger nobody scouted", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    for (const [soc, check] of [
      [0.55, (el: Element) => expect(el.querySelector('[aria-label="The run"]')?.textContent).toContain("Dairy Queen (at the Supercharger)")],
      [0.8, (el: Element) => {
        const link = Array.from(el.querySelectorAll('[aria-label="The run"] .tile-links a')).find((a) => a.textContent === "Find food");
        expect(link?.getAttribute("href")).toContain("near%20me");
      }],
    ] as const) {
      localStorage.clear();
      localStorage.setItem("cyberrover-trip-v2", JSON.stringify({ startSocWednesday: soc }));
      const el = document.createElement("div");
      document.body.appendChild(el);
      await act(async () => {
        createRoot(el).render(<App />);
      });
      click(el.querySelectorAll(".sols .sol")[0]);
      check(el);
      el.remove();
    }
  });
});


describe("decisions on Today", () => {
  const open = async (iso: string) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
    localStorage.clear();
    const el = document.createElement("div");
    document.body.appendChild(el);
    await act(async () => {
      createRoot(el).render(<App />);
    });
    click(el.querySelectorAll(".sols .sol")[0]);
    return el;
  };

  it("answers on the card: Keep clears it and stays cleared, Switch changes the plan with Undo", async () => {
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const el = await open("2026-12-16T16:00:00-05:00");
    const tile = () => el.querySelector(".alert-tile.decide");
    expect(tile()?.querySelector(".v")?.textContent).toBe("Daytona?");
    const buttons = () => Array.from(tile()?.querySelectorAll(".decide-btn") ?? []).map((b) => b.textContent);
    expect(buttons()).toEqual(["Keep Jacksonville", "Switch to Daytona"]);
    click(byText(tile()!, ".decide-btn", "Switch to Daytona"));
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.WED).toBe("C");
    click(byText(el, ".confirm-bar button", "Undo"));
    expect(JSON.parse(localStorage.getItem("cyberrover-trip-v2")!).selections.WED).toBe("A");
    click(byText(tile()!, ".decide-btn", "Keep Jacksonville"));
    expect(tile()).toBeNull();
    expect(JSON.parse(localStorage.getItem("cyberrover-decided-v1")!)).toEqual({ "WED|pass|C": "A" });
    el.remove();
  });

  it("drops a decision once its last call has passed", async () => {
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const el = await open("2026-12-16T23:10:00-05:00");
    expect(el.querySelector(".alert-tile.decide")).toBeNull();
    el.remove();
  });
});
