import { useEffect, useRef, useState } from "react";
import { formatClock } from "../engine";
import { appendLog, evrLine, readLog, removeLog, type LogEntry, type LogKind } from "../rover/log";
import { gapWords, type TrackReading } from "../rover/tracking";
import type { DaySchedule } from "../rover/schedule";
import { useTruck } from "../truck/useTruck";
import { freshReading } from "../truck/charge";
import { Battery, Icon, RoverRing, type IconName } from "./parts";
import { shortStop, townOf } from "./BatteryRoute";
import type { GpsState } from "./useDevice";

const DRAFT_KEY = "cyberrover-note-draft";
const ZONE = "America/New_York";

interface Quick {
  id: string;
  kind: LogKind;
  label: string;
  /** What the entry says; departures and arrivals add the place. */
  text: string;
  icon: IconName;
  who?: string;
}

const TRUCK: Quick[] = [
  { id: "depart", kind: "depart", label: "Departed", text: "departed", icon: "truck" },
  { id: "plug", kind: "charge", label: "Plugged in", text: "plugged in", icon: "bolt" },
  { id: "unplug", kind: "charge", label: "Unplugged", text: "unplugged", icon: "plug" },
  { id: "arrive", kind: "arrive", label: "Arrived", text: "arrived", icon: "bed" },
];

const FAMILY: Quick[] = [
  { id: "fed", kind: "stop", label: "Fed", who: "Brody", text: "Brody fed", icon: "bottle" },
  { id: "diaper", kind: "stop", label: "Diaper", who: "Brody", text: "Brody diaper", icon: "diaper" },
  { id: "walk", kind: "stop", label: "Walk", who: "Nash", text: "Nash walked", icon: "paw" },
  { id: "water", kind: "stop", label: "Water", who: "Minnie", text: "Minnie water and litter", icon: "cat" },
];

const MORE: Quick[] = [
  { id: "break", kind: "stop", label: "Break taken", text: "break taken", icon: "baby" },
  { id: "fix", kind: "fix", label: "Mark position", text: "position", icon: "loc" },
];

function clockOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ZONE });
}

function dayOf(date: Date): string {
  return date.toLocaleDateString("en-US", { timeZone: ZONE });
}

/** Which button made an entry, read from its words so older entries still match. */
function quickFor(entry: LogEntry): Quick | null {
  const t = entry.text.toLowerCase();
  for (const q of [...TRUCK, ...FAMILY, ...MORE]) {
    if (q.id === "plug" && t.startsWith("unplugged")) continue;
    if (t.startsWith(q.text.toLowerCase())) return q;
  }
  // Earlier versions wrote "Minnie water/litter".
  if (t.startsWith("minnie")) return FAMILY[3];
  return null;
}

function iconFor(entry: LogEntry): IconName {
  return quickFor(entry)?.icon ?? (entry.kind === "note" ? "list" : "check");
}

export function Log(props: {
  gps: GpsState;
  reading: TrackReading | null;
  schedule: DaySchedule;
  nowAbs: number;
  fromPlace: string;
  toPlace: string;
}) {
  const { schedule } = props;
  const truck = useTruck();
  const truckSoc = truck && freshReading(truck.reading, Date.now()) ? truck.reading.soc : null;
  const truckOdo = truck && freshReading(truck.reading, Date.now()) ? truck.reading.odometerMi : null;
  const [entries, setEntries] = useState<LogEntry[]>(() => readLog());
  const [soc, setSoc] = useState("");
  const [note, setNoteState] = useState(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [noteOpen, setNoteOpen] = useState(() => note !== "");
  const setNote = (value: string) => {
    setNoteState(value);
    try {
      localStorage.setItem(DRAFT_KEY, value);
    } catch {
      /* private mode */
    }
  };
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: string; text: string } | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => void (timer.current != null && window.clearTimeout(timer.current)), []);

  const add = (q: Pick<Quick, "kind" | "text" | "label">) => {
    const typed = Number(soc);
    const pct = soc !== "" && Number.isFinite(typed) ? typed : truckSoc;
    const text = q.kind === "depart" ? `${q.text} ${props.fromPlace}` : q.kind === "arrive" ? `${q.text} ${props.toPlace}` : q.text;
    const at = new Date().toISOString();
    const next = appendLog({
      at,
      kind: q.kind,
      text,
      soc: pct != null ? Math.min(1, Math.max(0, pct / 100)) : undefined,
      lat: props.gps.point?.lat,
      lon: props.gps.point?.lon,
      gapMinutes: props.reading?.onRoute ? Math.round(props.reading.gapMinutes) : undefined,
      odoMi: truckOdo ?? undefined,
    });
    setEntries(next);
    setSoc("");
    const added = next[next.length - 1];
    setToast({ id: added.id, text: `${q.label} logged at ${clockOf(at)}` });
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 5000);
  };

  const undo = () => {
    if (!toast) return;
    setEntries(removeLog(toast.id));
    setToast(null);
  };

  const exportLog = async () => {
    const text = entries.map(evrLine).join("\n");
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    try {
      if (nav.share) await nav.share({ title: "Rover mission log", text });
      else await navigator.clipboard.writeText(text);
    } catch {
      /* share sheet closed */
    }
  };

  const today = dayOf(new Date());
  const todays = entries.filter((e) => dayOf(new Date(e.at)) === today).reverse();
  const earlier = entries.filter((e) => dayOf(new Date(e.at)) !== today).reverse();
  const lastOf = (id: string, list: LogEntry[] = todays) => list.find((e) => quickFor(e)?.id === id) ?? null;

  // What the truck most likely does next, from today's entries and the plan.
  const truckEvents = todays.filter((e) => TRUCK.some((q) => q.id === quickFor(e)?.id));
  const lastTruck = truckEvents[0] ? quickFor(truckEvents[0])!.id : null;
  const plugs = todays.filter((e) => quickFor(e)?.id === "plug").length;
  const chargeStops = schedule.stops.filter((s) => s.kind === "charge" || s.kind === "work");
  const tracked = props.reading?.onRoute ? props.reading : null;
  const nextCharge = tracked ? chargeStops.find((s) => s.mile > tracked.mile - 1) : chargeStops[plugs];
  const thisCharge = chargeStops[Math.max(0, plugs - 1)];
  const last = schedule.stops[schedule.stops.length - 1];
  let likelyId: string;
  let likelySub: string;
  if (lastTruck == null) {
    likelyId = "depart";
    likelySub = `${shortStop(schedule.stops[0])} · due ${formatClock(schedule.day.departAbs)}`;
  } else if (lastTruck === "plug") {
    likelyId = "unplug";
    likelySub = thisCharge ? `${shortStop(thisCharge)} · due ${formatClock(thisCharge.departAbs)}` : "After charge";
  } else if (lastTruck === "arrive") {
    likelyId = "depart";
    likelySub = "Tomorrow's start";
  } else if (nextCharge) {
    likelyId = "plug";
    likelySub = `${shortStop(nextCharge)} · due ${formatClock(nextCharge.arriveAbs)}`;
  } else {
    likelyId = "arrive";
    likelySub = `${townOf(last.name)} · due ${formatClock(last.arriveAbs)}`;
  }
  const likely = TRUCK.find((q) => q.id === likelyId)!;
  const hint: Record<string, string> = {
    depart: `From ${shortStop(schedule.stops[0])}`,
    plug: nextCharge ? shortStop(nextCharge) : "At a charger",
    unplug: "After charge",
    arrive: shortStop(last),
  };

  return (
    <div className="screen">
      <section className="panel" aria-label="Truck">
        <div className="row">
          <span className="label">Truck</span>
          {truckSoc != null && (
            <span className="sub">
              <Battery frac={truckSoc / 100} /> <b className="charge-text">{Math.round(truckSoc)}%</b> from truck
            </span>
          )}
        </div>
        <button className="likely" onClick={() => add(likely)}>
          <span className="disc">
            <Icon name={likely.icon} size={26} />
          </span>
          <span>
            <span className="k">LIKELY NEXT</span>
            <span className="v" style={{ display: "block" }}>
              {likely.label}
            </span>
            <span className="s">{likelySub}</span>
          </span>
          <Icon name="plus" size={24} />
        </button>
        <div className="ev-grid">
          {TRUCK.filter((q) => q.id !== likelyId).map((q) => {
            const done = lastOf(q.id);
            return (
              <button key={q.id} className={`ev ${done ? "logged" : ""}`} onClick={() => add(q)} aria-label={`Log ${q.label}`}>
                <span className="disc">
                  <Icon name={q.icon} size={18} />
                </span>
                {done && (
                  <span className="done" aria-label="Logged today">
                    <Icon name="check" size={14} />
                  </span>
                )}
                <span className="v">{q.label}</span>
                <span className="s">{done ? clockOf(done.at) : hint[q.id]}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel" aria-label="Family">
        <span className="label">Family</span>
        <div className="ev-grid two">
          {FAMILY.map((q) => {
            const done = lastOf(q.id, [...entries].reverse());
            return (
              <button key={q.id} className="ev fam" onClick={() => add({ ...q, label: `${q.who} ${q.label.toLowerCase()}` })} aria-label={`Log ${q.text}`}>
                <span className="disc">
                  <Icon name={q.icon} size={20} />
                </span>
                <span className="who">{q.who?.toUpperCase()}</span>
                <span className="v">{q.label}</span>
                <span className="s">{done ? `Last ${clockOf(done.at)}` : "Not yet"}</span>
              </button>
            );
          })}
        </div>
        <div className="more-row">
          {MORE.map((q) => (
            <button key={q.id} className="btn ghost" onClick={() => add(q)}>
              <Icon name={q.icon} size={16} /> {q.label}
            </button>
          ))}
          <input
            aria-label="Battery now, in %"
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            placeholder={truckSoc != null ? `Battery ${Math.round(truckSoc)}%` : "Battery %"}
            value={soc}
            onChange={(e) => setSoc(e.target.value)}
          />
        </div>
      </section>

      <section className="panel" aria-label="Mission log">
        <div className="row">
          <span className="label">
            Today · {todays.length} {todays.length === 1 ? "entry" : "entries"}
          </span>
          <span className="btn-row" style={{ margin: 0 }}>
            {entries.length > 0 && (
              <button className="mini" onClick={exportLog} aria-label="Share the whole log">
                <Icon name="share" size={16} />
              </button>
            )}
            <button className="btn ghost" style={{ minHeight: 40 }} onClick={() => setNoteOpen((v) => !v)} aria-expanded={noteOpen}>
              <Icon name="plus" size={16} /> Note
            </button>
          </span>
        </div>
        {noteOpen && (
          <div className="note-row">
            <input aria-label="Note" type="text" value={note} placeholder="What happened" onChange={(e) => setNote(e.target.value)} />
            <button
              className="btn solid"
              disabled={!note.trim()}
              onClick={() => {
                add({ kind: "note", text: note.trim(), label: "Note" });
                setNote("");
                setNoteOpen(false);
              }}
            >
              Add
            </button>
          </div>
        )}
        {todays.length === 0 && <p className="empty">Nothing logged today. Each entry keeps the time, place, battery and gap to plan.</p>}
        <div className="entries">
          {todays.map((entry) => (
            <Entry
              key={entry.id}
              entry={entry}
              isNew={toast?.id === entry.id}
              confirming={confirmId === entry.id}
              onAsk={() => setConfirmId(entry.id)}
              onDelete={() => {
                setEntries(removeLog(entry.id));
                setConfirmId(null);
              }}
            />
          ))}
        </div>
        {earlier.length > 0 && (
          <details className="manual">
            <summary>
              {earlier.length} earlier {earlier.length === 1 ? "entry" : "entries"}
            </summary>
            <div className="entries">
              {earlier.map((entry) => (
                <Entry
                  key={entry.id}
                  entry={entry}
                  isNew={false}
                  day
                  confirming={confirmId === entry.id}
                  onAsk={() => setConfirmId(entry.id)}
                  onDelete={() => {
                    setEntries(removeLog(entry.id));
                    setConfirmId(null);
                  }}
                />
              ))}
            </div>
          </details>
        )}
      </section>

      <RoverRing />

      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span className="ok">
            <Icon name="check" size={14} />
          </span>
          <span className="grow">{toast.text}</span>
          <button className="undo" onClick={undo}>
            <Icon name="undo" size={18} /> Undo
          </button>
          <span className="timer" />
        </div>
      )}
    </div>
  );
}

function Entry(props: { entry: LogEntry; isNew: boolean; day?: boolean; confirming: boolean; onAsk: () => void; onDelete: () => void }) {
  const { entry } = props;
  const words = entry.text.charAt(0).toUpperCase() + entry.text.slice(1);
  const bits: string[] = [];
  if (entry.gapMinutes != null) bits.push(gapWords(entry.gapMinutes));
  if (entry.soc != null) bits.push(`${Math.round(entry.soc * 100)}%`);
  const date = new Date(entry.at);
  const when = props.day ? `${date.toLocaleDateString("en-US", { weekday: "short", timeZone: ZONE })} ${clockOf(entry.at)}` : clockOf(entry.at);
  return (
    <div className={`entry ${props.isNew ? "new" : ""}`}>
      <span className="t">{when}</span>
      <Icon name={iconFor(entry)} size={18} />
      <span>
        <span className="w" style={{ display: "block" }}>
          {words}
        </span>
        {bits.length > 0 && <span className="s">{bits.join(" · ")}</span>}
      </span>
      {props.isNew ? (
        <span className="tag">NEW</span>
      ) : props.confirming ? (
        <button className="mini danger" onClick={props.onDelete}>
          Delete
        </button>
      ) : (
        <button className="x" aria-label={`Delete ${entry.text}`} onClick={props.onAsk}>
          <Icon name="x" size={16} />
        </button>
      )}
    </div>
  );
}
