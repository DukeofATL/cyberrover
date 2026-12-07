import { APP_DEFAULTS, type PlanInput } from "../engine";
import { formatDuration } from "../ui/display";
import { Icon } from "../ui/icons";

export function SettingsView({
  input,
  night,
  onInput,
  onNight,
  onReset,
}: {
  input: PlanInput;
  night: "auto" | "on" | "off";
  onInput: (next: PlanInput) => void;
  onNight: (mode: "auto" | "on" | "off") => void;
  onReset: () => void;
}) {
  const set = (patch: Partial<PlanInput>) => onInput({ ...input, ...patch });
  return (
    <section className="stack" id="panel-settings" role="tabpanel" aria-labelledby="tab-settings">
      <h1 className="screen-title">Settings</h1>
      <div>
        <p className="cap">Night Drive</p>
        <div className="night-toggle" role="group" aria-label="Night Drive">
          {(["auto", "on", "off"] as const).map((mode) => (
            <button key={mode} type="button" className={night === mode ? "is-on" : ""} aria-pressed={night === mode} onClick={() => onNight(mode)}>
              <Icon name={mode === "off" ? "sun" : "moon"} size={18} />
              <span>{mode === "auto" ? "Auto" : mode === "on" ? "On" : "Off"}</span>
              <small>{mode === "auto" ? "After sunset" : mode === "on" ? "Dim now" : "Day palette"}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="seg" role="group" aria-label="Efficiency">
        <button type="button" className={input.scenario === "BASE" ? "is-on" : ""} aria-pressed={input.scenario === "BASE"} onClick={() => set({ scenario: "BASE" })}>
          Baseline
          <small>2.3 mi/kWh</small>
        </button>
        <button type="button" className={input.scenario === "COLD" ? "is-on" : ""} aria-pressed={input.scenario === "COLD"} onClick={() => set({ scenario: "COLD" })}>
          Cold
          <small>2.0 mi/kWh</small>
        </button>
      </div>
      <label className="field">
        <span className="cap">Florence work stop</span>
        <strong className="mono">{formatDuration(input.florenceMinutes)}</strong>
        <input
          type="range"
          min={30}
          max={180}
          step={5}
          value={input.florenceMinutes}
          onChange={(event) => set({ florenceMinutes: Number(event.target.value) })}
        />
      </label>
      <label className="field">
        <span className="cap">Charge leaving home</span>
        <strong>{Math.round(input.startSocWednesday * 100)}%</strong>
        <input
          type="range"
          min={50}
          max={100}
          step={1}
          value={Math.round(input.startSocWednesday * 100)}
          onChange={(event) => set({ startSocWednesday: Number(event.target.value) / 100 })}
        />
      </label>
      <label className="field">
        <span className="cap">Charge leaving hotels</span>
        <strong>{Math.round(input.morningSoc * 100)}%</strong>
        <input
          type="range"
          min={50}
          max={100}
          step={1}
          value={Math.round(input.morningSoc * 100)}
          onChange={(event) => set({ morningSoc: Number(event.target.value) / 100 })}
        />
      </label>
      <button type="button" className="reset" onClick={onReset}>
        Reset to recommended: Wed A, Thu B, Mon Colonial Heights, Tue Pooler
      </button>
      <p className="dim">Choices stay on this phone. {APP_DEFAULTS.scenario === "BASE" ? "Works offline." : ""}</p>
    </section>
  );
}
