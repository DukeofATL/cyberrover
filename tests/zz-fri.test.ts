import { it } from "vitest";
import { APP_DEFAULTS } from "../src/engine/model";
import { planTrip } from "../src/engine/plan";
import { daySchedule } from "../src/rover/schedule";
it("p", () => {
  for (const thu of ["A","B","C"] as const) {
  const input = { ...APP_DEFAULTS, selections: { ...APP_DEFAULTS.selections, THU: thu }, morningSoc: 0.85 };
  const plan = planTrip(input);
  const s = daySchedule(plan, input, "FRI");
  console.log(thu, plan.days.find(d=>d.id==="FRI")!.miles);
  for (const st of s.stops) console.log(" ", st.kind, st.name, Math.round(st.mile), st.arriveSoc.toFixed(3), st.departSoc.toFixed(3), Math.round(st.minutes));
  }
});
