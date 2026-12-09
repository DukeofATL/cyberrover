// @vitest-environment jsdom
// Every what-if day map, on short phone screens: stop cards never overlap or run off the map, the
// rings never crowd each other or a stop, and nothing draws as NaN.
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { APP_DEFAULTS, DAY_ORDER, planTrip, withChoice, type DayId, type Letter, type PlanInput, type ChoiceDayId } from "../src/engine";
import { daySchedule, type DaySchedule } from "../src/rover/schedule";
import { Traverse, type WhatIfLayer } from "../src/ui/Traverse";

const issues: string[] = [];
const stats: Record<string, number> = {};
void stats;
const longNames = new Set<string>();
let MW = 364;
let MH = 360;

function geom(el: Element) {
  const cls = (el as HTMLElement).classList;
  if (cls?.contains("map")) {
    const min = parseFloat((el as HTMLElement).style.getPropertyValue("--map-min")) || 0;
    const mh = Math.max(MH, min);
    return { width: MW, height: mh, top: 150, bottom: 150 + mh, left: 16, right: 16 + MW, x: 16, y: 150, toJSON() {} };
  }
  if (false) return { width: MW, height: MH, top: 150, bottom: 150 + MH, left: 16, right: 16 + MW, x: 16, y: 150, toJSON() {} };
  if (cls?.contains("trv")) return { width: MW + 16, height: 150 + MH + 8, top: 0, bottom: 150 + MH + 8, left: 8, right: 8 + MW + 16, x: 8, y: 0, toJSON() {} };
  return { width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0, x: 0, y: 0, toJSON() {} };
}

function schedulesOf(input: PlanInput) {
  const plan = planTrip(input);
  const out = {} as Record<DayId, DaySchedule>;
  for (const id of DAY_ORDER) out[id] = daySchedule(plan, input, id);
  return out;
}

function check(el: HTMLElement, tag: string, scale: number) {
  const svg = el.querySelector(".map svg")!;
  const [, , W, H] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
  if (el.innerHTML.includes("NaN")) issues.push(`${tag}: NaN in markup`);
  const cards = Array.from(el.querySelectorAll<HTMLElement>(".map-card"));
  stats.maxCards = Math.max(stats.maxCards ?? 0, cards.length);
  const half = 24 / scale;
  const ys = cards.map((c) => (parseFloat(c.style.top) / 100) * H).sort((a, b) => a - b);
  ys.forEach((y, i) => {
    if (y - half < -1 || y + half > H + 1) issues.push(`${tag}: card ${i} at ${y.toFixed(0)} of ${H} clipped`);
    if (i > 0 && y - ys[i - 1] < 2 * half - 1) issues.push(`${tag}: cards ${i - 1},${i} overlap (${(y - ys[i - 1]).toFixed(0)} < ${(2 * half).toFixed(0)})`);
  });
  for (const c of cards) {
    const n = c.querySelector(".n")?.textContent ?? "";
    const s = c.querySelector(".s")?.textContent ?? "";
    if (n.length > 17 || s.length > 22) longNames.add(`${n} | ${s}`);
  }
  // Stop circles and rings
  const stopCircles = Array.from(svg.querySelectorAll(":scope > g > circle:not(.stop-spot)"))
    .filter((c) => !c.closest(".wi-ring") && +c.getAttribute("r")! >= 9)
    .map((c) => ({ x: +c.getAttribute("cx")!, y: +c.getAttribute("cy")!, r: +c.getAttribute("r")! }));
  for (let i = 0; i < stopCircles.length; i += 1)
    for (let j = i + 1; j < stopCircles.length; j += 1) {
      const a = stopCircles[i];
      const b = stopCircles[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r) issues.push(`${tag}: stop circles overlap`);
    }
  for (const c of stopCircles) if (c.x - c.r < 0 || c.y - c.r < 0 || c.y + c.r > H || c.x + c.r > W * 0.51) issues.push(`${tag}: stop circle off map at ${c.x.toFixed(0)},${c.y.toFixed(0)}`);
  const rings = Array.from(svg.querySelectorAll(".wi-ring circle:not(.wi-ring-spot)")).map((c) => ({ x: +c.getAttribute("cx")!, y: +c.getAttribute("cy")! }));
  for (const r of rings) {
    if (r.x < 12 || r.y < 12 || r.y > H - 12 || r.x > W * 0.51 - 12) issues.push(`${tag}: ring off map at ${r.x.toFixed(0)},${r.y.toFixed(0)}`);
    for (const c of stopCircles) {
      const d = Math.hypot(c.x - r.x, c.y - r.y);
      if (d < c.r + 12 - 1 && d > 0.5) issues.push(`${tag}: ring touches a stop (${d.toFixed(0)})`);
      if (d <= 0.5) issues.push(`${tag}: ring on a stop`);
    }
  }
  for (let i = 0; i < rings.length; i += 1)
    for (let j = i + 1; j < rings.length; j += 1) {
      const d = Math.hypot(rings[i].x - rings[j].x, rings[i].y - rings[j].y);
      if (d < 24) issues.push(`${tag}: rings overlap (${d.toFixed(0)})`);
    }
  // The bridge label keeps clear of stop circles and rings.
  const bridge = Array.from(svg.querySelectorAll("text")).find((t) => t.textContent === "TAPPAN ZEE");
  if (bridge) {
    const tx = +bridge.getAttribute("x")!;
    const ty = +bridge.getAttribute("y")!;
    const x0 = bridge.getAttribute("text-anchor") === "end" ? tx - 68 : tx;
    const box = { x0, x1: x0 + 68, y0: ty - 8, y1: ty + 2 };
    for (const c of [...stopCircles, ...rings.map((r) => ({ ...r, r: 12 }))]) {
      const nx = Math.max(box.x0, Math.min(c.x, box.x1));
      const ny = Math.max(box.y0, Math.min(c.y, box.y1));
      if (Math.hypot(c.x - nx, c.y - ny) < c.r) issues.push(`${tag}: bridge label under a circle`);
    }
  }
  // Ring tap targets (44 px) vs each other
  const ringBtns = Array.from(el.querySelectorAll<HTMLElement>(".map-ring")).map((b) => ({ x: (parseFloat(b.style.left) / 100) * W, y: (parseFloat(b.style.top) / 100) * H }));
  for (let i = 0; i < ringBtns.length; i += 1)
    for (let j = i + 1; j < ringBtns.length; j += 1) {
      const d = Math.hypot(ringBtns[i].x - ringBtns[j].x, ringBtns[i].y - ringBtns[j].y) * scale;
      if (d < 40) issues.push(`${tag}: ring buttons overlap (${d.toFixed(0)} px)`);
    }
}

describe("traverse day map under stress", () => {
  it("keeps cards and rings apart on short screens", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const orig = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      return geom(this) as DOMRect;
    };
    const letters: Letter[] = ["A", "B", "C"];
    const plan0 = schedulesOf(APP_DEFAULTS);
    const sizes = [
      { mw: 336, mh: 300 },
      { mw: 444, mh: 300 },
    ];
    let n = 0;
    for (const base of [APP_DEFAULTS, { ...APP_DEFAULTS, route: "I95" as const, startSocWednesday: 0.55, morningSoc: 0.55 }])
      for (const t of letters)
        for (const m of letters) {
          const w = letters[n % 3];
          const u = letters[(n + 1) % 3];
          let input: PlanInput = base;
          for (const [d, l] of [["WED", w], ["THU", t], ["MON", m], ["TUE", u]] as [ChoiceDayId, Letter][]) input = withChoice(input, d, l);
          const sch = schedulesOf(input);
          for (const day of DAY_ORDER) {
            const sz = sizes[n++ % sizes.length];
            MW = sz.mw;
            MH = sz.mh;
            const whatIf: WhatIfLayer = { on: true, saved: true, onToggle: () => {}, picks: input.selections, driven: new Set(), onPick: () => {}, onOpenDay: () => {} };
            const el = document.createElement("div");
            document.body.appendChild(el);
            const root = createRoot(el);
            await act(async () => {
              root.render(
                <Traverse schedules={sch} planSchedules={plan0} dayId={day} activeDay="WED" reading={null} gpsPoint={null} route={input.route ?? "I95"} onPickDay={() => {}} sandbox whatIf={whatIf} sheetGap={260} />,
              );
            });
            await act(async () => {
              window.dispatchEvent(new Event("resize"));
            });
            check(el, `${w}${t}${m}${u} ${day} ${sz.mw}x${sz.mh}`, sz.mw / 340);
            act(() => root.unmount());
            el.remove();
          }
        }
    Element.prototype.getBoundingClientRect = orig;
    expect(issues).toEqual([]);
  }, 60000);
});
