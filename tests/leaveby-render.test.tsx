// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import App from "../src/App";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { tripInstant } from "../src/conditions/time";

afterEach(() => {
  vi.useRealTimers();
});

describe("leave-by card on Today", () => {
  it("shows 20 minutes before Wednesday's departure with the first stop, and not an hour before", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    const wed = planTrip(APP_DEFAULTS).days.find((d) => d.id === "WED")!;
    const render = async (offsetMin: number) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(tripInstant(wed.departAbs - offsetMin));
      const el = document.createElement("div");
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => {
        root.render(<App />);
      });
      const text = el.querySelector('[aria-label="Leave by"]')?.textContent ?? null;
      act(() => root.unmount());
      el.remove();
      vi.useRealTimers();
      return text;
    };
    const card = await render(20);
    expect(card).toContain("IN 20 MIN");
    expect(card).toContain("First stop");
    expect(card).toMatch(/Plan leaves at \d+%/);
    expect(await render(60)).toBeNull();
  });
});
