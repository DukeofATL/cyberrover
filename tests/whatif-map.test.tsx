// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { APP_DEFAULTS, DAY_ORDER, planTrip, type DayId } from "../src/engine";
import { daySchedule, type DaySchedule } from "../src/rover/schedule";
import { Traverse, type WhatIfLayer } from "../src/ui/Traverse";

// The what-if day map shows only the day in question: no other days' routes, no truck, and no gray
// plan line under a route that matches the plan.
describe("what-if day map", () => {
  it("keeps to the day's own route when the what-if matches the plan", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const input = APP_DEFAULTS;
    const plan = planTrip(input);
    const schedules = {} as Record<DayId, DaySchedule>;
    for (const id of DAY_ORDER) schedules[id] = daySchedule(plan, input, id);
    const home = schedules.WED.stops[0].point!;
    const whatIf: WhatIfLayer = {
      on: true,
      saved: false,
      onToggle: () => {},
      picks: input.selections,
      driven: new Set(),
      onPick: () => {},
      onOpenDay: () => {},
    };
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => {
      root.render(
        <Traverse
          schedules={schedules}
          planSchedules={schedules}
          dayId="WED"
          activeDay="WED"
          reading={null}
          gpsPoint={home}
          route="I95"
          onPickDay={() => {}}
          sandbox
          whatIf={whatIf}
          sheetGap={220}
        />,
      );
    });
    expect(el.querySelector(".trv-rover")).toBeNull();
    const dashed = Array.from(el.querySelectorAll(".map svg path")).filter((p) => p.getAttribute("stroke-dasharray"));
    expect(dashed).toHaveLength(0);
    expect(el.querySelectorAll(".map-ring")).toHaveLength(2);
    act(() => root.unmount());
  });
});
