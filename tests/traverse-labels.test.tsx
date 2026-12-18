// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { APP_DEFAULTS, DAY_ORDER, planTrip, type DayId } from "../src/engine";
import { daySchedule, type DaySchedule } from "../src/rover/schedule";
import { Traverse } from "../src/ui/Traverse";

// The truck marker must never sit on a town label in the whole-trip map, wherever it is.
describe("whole-trip map labels", () => {
  it("keep clear of the truck at every overnight stop", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const input = APP_DEFAULTS;
    const plan = planTrip(input);
    const schedules = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) schedules[id] = daySchedule(plan, input, id);
    const spots = DAY_ORDER.flatMap((id) => schedules[id].stops.filter((s) => s.point).map((s) => s.point!));
    for (const point of spots) {
      const el = document.createElement("div");
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => {
        root.render(
          <Traverse schedules={schedules} dayId="WED" activeDay="WED" reading={null} gpsPoint={point} route="I95" onPickDay={() => {}} />,
        );
      });
      const tripBtn = Array.from(el.querySelectorAll("button")).find((b) => /trip/i.test(b.textContent ?? ""));
      act(() => tripBtn!.click());
      const pill = el.querySelector(".trv-rover rect")!;
      const px0 = Number(pill.getAttribute("x"));
      const py0 = Number(pill.getAttribute("y"));
      const px1 = px0 + Number(pill.getAttribute("width"));
      const py1 = py0 + Number(pill.getAttribute("height"));
      const labels = Array.from(el.querySelectorAll("svg text")).filter((t) => Number(t.getAttribute("font-size")) >= 11 && t.getAttribute("font-weight") === "600");
      for (const t of labels) {
        const x = Number(t.getAttribute("x"));
        const y = Number(t.getAttribute("y"));
        const w = (t.textContent ?? "").length * 7.4;
        const x0 = t.getAttribute("text-anchor") === "end" ? x - w : x;
        const touches = x0 < px1 && x0 + w > px0 && y - 13 < py1 && y + 18 > py0;
        expect(touches, `${t.textContent} under the truck at ${point.lat},${point.lon}`).toBe(false);
      }
      act(() => root.unmount());
      el.remove();
    }
  });
});

// On a day's map the stop cards sit on the right; none may cover the truck, wherever it is on that day.
describe("day map cards", () => {
  it("never cover the truck at any stop on any day", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const plan = planTrip(APP_DEFAULTS);
    const schedules = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) schedules[id] = daySchedule(plan, APP_DEFAULTS, id);
    for (const day of DAY_ORDER) {
      for (const stop of schedules[day].stops.filter((s) => s.point)) {
        const el = document.createElement("div");
        document.body.appendChild(el);
        const root = createRoot(el);
        await act(async () => {
          root.render(<Traverse schedules={schedules} dayId={day} activeDay={day} reading={null} gpsPoint={stop.point!} route="I95" onPickDay={() => {}} />);
        });
        const svg = el.querySelector(".map svg")!;
        const [, , W, H] = svg.getAttribute("viewBox")!.split(" ").map(Number);
        const pill = el.querySelector(".trv-rover rect")!;
        const x0 = Number(pill.getAttribute("x"));
        const y0 = Number(pill.getAttribute("y"));
        const x1 = x0 + Number(pill.getAttribute("width"));
        const y1 = y0 + Number(pill.getAttribute("height"));
        expect(x0, `${stop.name} pill off the left edge`).toBeGreaterThanOrEqual(0);
        for (const card of Array.from(el.querySelectorAll<HTMLElement>(".map-card"))) {
          const top = (parseFloat(card.style.top) / 100) * H;
          const covers = x1 > 0.51 * W && y1 > top - 24 && y0 < top + 24;
          expect(covers, `${card.textContent} covers the truck at ${stop.name} on ${day}`).toBe(false);
        }
        act(() => root.unmount());
        el.remove();
      }
    }
  });
});
