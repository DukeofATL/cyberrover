import type { PlanInput } from "../engine";

export function Controls({ input, onChange }: { input: PlanInput; onChange: (next: PlanInput) => void }) {
  const set = (patch: Partial<PlanInput>) => onChange({ ...input, ...patch });
  return (
    <section className="panel" id="controls" aria-label="Trip inputs">
      <div className="scenario" role="group" aria-label="Scenario">
        <button
          type="button"
          className={input.scenario === "BASE" ? "is-on" : ""}
          aria-pressed={input.scenario === "BASE"}
          onClick={() => set({ scenario: "BASE" })}
        >
          Baseline
          <small>2.3 mi/kWh</small>
        </button>
        <button
          type="button"
          className={input.scenario === "COLD" ? "is-on" : ""}
          aria-pressed={input.scenario === "COLD"}
          onClick={() => set({ scenario: "COLD" })}
        >
          Cold
          <small>2.0 mi/kWh</small>
        </button>
      </div>
      <label className="slider">
        <span>
          Florence work stop <strong>{Math.round(input.florenceMinutes)} min</strong>
        </span>
        <input
          id="florence"
          type="range"
          min={30}
          max={180}
          step={5}
          value={input.florenceMinutes}
          onChange={(event) => set({ florenceMinutes: Number(event.target.value) })}
        />
      </label>
      <label className="slider">
        <span>
          Charge leaving home <strong>{Math.round(input.startSocWednesday * 100)}%</strong>
        </span>
        <input
          id="start-soc"
          type="range"
          min={50}
          max={100}
          step={1}
          value={Math.round(input.startSocWednesday * 100)}
          onChange={(event) => set({ startSocWednesday: Number(event.target.value) / 100 })}
        />
      </label>
      <label className="slider">
        <span>
          Charge leaving hotels <strong>{Math.round(input.morningSoc * 100)}%</strong>
        </span>
        <input
          id="morning-soc"
          type="range"
          min={50}
          max={100}
          step={1}
          value={Math.round(input.morningSoc * 100)}
          onChange={(event) => set({ morningSoc: Number(event.target.value) / 100 })}
        />
      </label>
      <p className="fine">
        Premium Cybertruck, 123 kWh. Driving hours are what the 8.5 h limit uses. Charging and the Florence block
        still land in the arrival time. Leave an hour later on Wednesday and Thursday to match the delay case.
      </p>
    </section>
  );
}
