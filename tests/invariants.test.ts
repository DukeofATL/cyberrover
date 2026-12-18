import { expect, it } from "vitest";
import { APP_DEFAULTS, DAY_ORDER, planTrip } from "../src/engine";
import { daySchedule } from "../src/rover/schedule";
it("keeps every day's stops in order, finite, and above the buffer across picks, charge levels, weather and routes", () => {
  const issues: string[] = [];
  let runs = 0;
  for (const thu of ["A", "B", "C"] as const)
  for (const mon of ["A", "C"] as const)
  for (const tue of ["A", "C"] as const)
  for (const soc of [0.6, 1.0])
  for (const scenario of ["BASE", "COLD"] as const)
  for (const route of ["BYPASS"] as const)
  for (const extra of [false, true]) {
    const input = { ...APP_DEFAULTS, selections: { ...APP_DEFAULTS.selections, THU: thu, MON: mon, TUE: tue }, morningSoc: soc, startSocWednesday: soc, scenario, route,
      efficiencyScale: 1.9 / 2.3,
      ...(extra ? { extraStops: [{ id: "x", dayId: "FRI" as const, mile: 60, minutes: 45, charging: true, label: "x" }, { id: "y", dayId: "THU" as const, mile: 400, minutes: 30, charging: false, label: "y" }] } : {}) };
    const plan = planTrip(input);
    for (const id of DAY_ORDER) {
      runs++;
      const s = daySchedule(plan, input, id);
      const tag = `${id} thu${thu} mon${mon} tue${tue} soc${soc} ${scenario} ${route} extra${extra}`;
      const ids = new Set<string>();
      s.stops.forEach((st, i) => {
        if (ids.has(st.id)) issues.push(`${tag}: dup id ${st.id}`); ids.add(st.id);
        for (const [k, v] of Object.entries({ arriveAbs: st.arriveAbs, departAbs: st.departAbs, minutes: st.minutes, chargeMin: st.chargeMin, arriveSoc: st.arriveSoc, departSoc: st.departSoc, mile: st.mile }))
          if (!Number.isFinite(v)) issues.push(`${tag}: ${st.name} ${k} not finite`);
        if (st.minutes < -0.01) issues.push(`${tag}: ${st.name} negative minutes ${st.minutes}`);
        if (Math.abs(st.departAbs - st.arriveAbs - (st.kind === "depart" ? st.departAbs - st.arriveAbs : st.minutes)) > 0.5 && st.kind !== "arrive" && st.kind !== "depart") issues.push(`${tag}: ${st.name} depart-arrive ${Math.round(st.departAbs - st.arriveAbs)} != minutes ${Math.round(st.minutes)}`);
        if (st.arriveSoc < 0.1 - 1e-6) issues.push(`${tag}: ${st.name} arrives ${(st.arriveSoc*100).toFixed(1)}%`);
        if (st.departSoc > 1.0001 || st.arriveSoc > 1.0001) issues.push(`${tag}: ${st.name} soc over 100`);
        if ((st.kind === "charge" || st.kind === "work") && st.departSoc < st.arriveSoc - 1e-6) issues.push(`${tag}: ${st.name} departs below arrival`);
        if (i > 0) {
          const p = s.stops[i - 1];
          if (st.mile < p.mile - 0.01) issues.push(`${tag}: miles out of order at ${st.name}`);
          if (st.arriveAbs < p.departAbs - 0.5) issues.push(`${tag}: time out of order at ${st.name} (${Math.round(st.arriveAbs - p.departAbs)})`);
          if (st.arriveSoc > p.departSoc + 1e-6 && p.kind !== "depart") issues.push(`${tag}: ${st.name} arrives with more than ${p.name} left (${st.arriveSoc.toFixed(3)} > ${p.departSoc.toFixed(3)})`);
        }
      });
      if (s.soc.end < 0.195 && soc >= 0.8) issues.push(`${tag}: ends ${(s.soc.end*100).toFixed(1)}%`);
      if (Math.abs(s.soc.end - s.stops[s.stops.length - 1].arriveSoc) > 1e-6) issues.push(`${tag}: soc.end mismatch`);
    }
  }
  expect(issues).toEqual([]);
  expect(runs).toBeGreaterThan(100);
});
