import { useState } from "react";
import { appendLog, evrLine, readLog, removeLog, type LogEntry, type LogKind } from "../rover/log";
import type { TrackReading } from "../rover/tracking";
import type { GpsState } from "./useDevice";

const DRAFT_KEY = "cyberrover-note-draft";

const QUICK: { kind: LogKind; label: string; text: string }[] = [
  { kind: "depart", label: "Departed", text: "departed" },
  { kind: "charge", label: "Plugged in", text: "plugged in" },
  { kind: "charge", label: "Unplugged", text: "unplugged" },
  { kind: "stop", label: "Brody fed", text: "Brody fed" },
  { kind: "stop", label: "Nash walked", text: "Nash walked" },
  { kind: "stop", label: "Minnie water/litter", text: "Minnie water and litter" },
  { kind: "arrive", label: "Arrived", text: "arrived" },
  { kind: "fix", label: "Mark position", text: "position" },
];

export function Log(props: { gps: GpsState; reading: TrackReading | null; fromPlace: string; toPlace: string }) {
  const [entries, setEntries] = useState<LogEntry[]>(() => readLog());
  const [soc, setSoc] = useState("");
  const [note, setNoteState] = useState(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const setNote = (value: string) => {
    setNoteState(value);
    try {
      localStorage.setItem(DRAFT_KEY, value);
    } catch {
      /* private mode */
    }
  };
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const add = (kind: LogKind, text: string) => {
    const pct = Number(soc);
    const full = kind === "depart" ? `${text} ${props.fromPlace}` : kind === "arrive" ? `${text} ${props.toPlace}` : text;
    setEntries(
      appendLog({
        at: new Date().toISOString(),
        kind,
        text: full,
        soc: soc !== "" && Number.isFinite(pct) ? Math.min(1, Math.max(0, pct / 100)) : undefined,
        lat: props.gps.point?.lat,
        lon: props.gps.point?.lon,
        gapMinutes: props.reading?.onRoute ? Math.round(props.reading.gapMinutes) : undefined,
      }),
    );
    setSoc("");
  };

  const exportLog = async () => {
    const text = entries.map(evrLine).join("\n");
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    try {
      if (nav.share) await nav.share({ title: "CyberRover mission log", text });
      else await navigator.clipboard.writeText(text);
    } catch {
      /* share sheet closed */
    }
  };

  return (
    <div className="screen">
      <section className="panel" aria-label="Log an event">
        <span className="label">Log event</span>
        <p className="sub">
          Every entry records the time, the phone's position when tracking is on, and the gap to plan. The return trip
          will learn from what's logged going north.
        </p>
        <div className="field">
          <label className="label" htmlFor="soc">
            Battery now (optional)
          </label>
          <input id="soc" type="number" inputMode="numeric" min={0} max={100} placeholder="%" value={soc} onChange={(e) => setSoc(e.target.value)} />
        </div>
        <div className="quick">
          {QUICK.map((q) => (
            <button key={q.label} className="btn ghost" onClick={() => add(q.kind, q.text)}>
              {q.label}
            </button>
          ))}
        </div>
        <div className="field">
          <label className="label" htmlFor="note">
            Note
          </label>
          <div className="seg">
            <input
              id="note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{ flex: 3, background: "var(--bg-2)", border: "1px solid var(--line)", color: "var(--text-1)", borderRadius: 8, minHeight: 40, padding: "0 10px" }}
            />
            <button
              className={note ? "on" : ""}
              onClick={() => {
                if (note.trim()) {
                  add("note", note.trim());
                  setNote("");
                }
              }}
            >
              Add
            </button>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Mission log">
        <div className="row">
          <span className="label">Mission log · {entries.length}</span>
          {entries.length > 0 && (
            <button className="btn ghost" onClick={exportLog}>
              Share
            </button>
          )}
        </div>
        {entries.length === 0 && <p className="empty">Nothing logged yet.</p>}
        <div style={{ marginTop: 6 }}>
          {[...entries].reverse().map((entry) => (
            <div className="evr" key={entry.id}>
              <span>
                {evrLine(entry)}
                {entry.gapMinutes != null ? ` Δ${entry.gapMinutes > 0 ? "+" : ""}${entry.gapMinutes}m` : ""}
              </span>
              {confirmId === entry.id ? (
                <button
                  className="mini danger"
                  onClick={() => {
                    setEntries(removeLog(entry.id));
                    setConfirmId(null);
                  }}
                >
                  DELETE
                </button>
              ) : (
                <button className="x" aria-label="Delete entry" onClick={() => setConfirmId(entry.id)}>
                  ✕
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
