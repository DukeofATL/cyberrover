// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import App from "../src/App";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
import { tripInstant } from "../src/conditions/time";

afterEach(() => {
  vi.useRealTimers();
});

describe("order-ahead card on Today", () => {
  it("shows 15 minutes before Wednesday's Daytona food run with Chick-fil-A's own site, and not an hour before", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    const plan = planTrip(APP_DEFAULTS);
    const stop = daySchedule(plan, APP_DEFAULTS, "WED").stops.find((s) => s.food)!;
    const render = async (offsetMin: number) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(tripInstant(stop.arriveAbs - offsetMin));
      const el = document.createElement("div");
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => {
        root.render(<App />);
      });
      const panel = el.querySelector('[aria-label="Order ahead"]');
      const out = panel ? { text: panel.textContent ?? "", href: panel.querySelector("a")?.getAttribute("href") ?? null } : null;
      const tileLink = el.querySelector('a[aria-label="Order ahead at Chick-fil-A"]')?.getAttribute("href") ?? null;
      act(() => root.unmount());
      el.remove();
      vi.useRealTimers();
      return { out, tileLink };
    };
    const soon = await render(15);
    expect(soon.out?.text).toContain("Order Chick-fil-A now");
    expect(soon.out?.text).toContain("IN 15 MIN");
    expect(soon.out?.text).toContain("grilled nuggets");
    expect(soon.out?.text).toContain("Rover never orders or pays");
    expect(soon.out?.href).toBe("https://www.chick-fil-a.com/menu");
    expect(soon.tileLink).toBe("https://www.chick-fil-a.com/menu");
    expect((await render(60)).out).toBeNull();
  });
});
