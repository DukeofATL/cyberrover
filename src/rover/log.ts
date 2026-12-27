/**
 * The mission log: what actually happened, kept on this phone.
 * Northbound entries are what the return plan will learn from.
 */
export type LogKind = "depart" | "arrive" | "charge" | "stop" | "note" | "fix";

export interface LogEntry {
  id: string;
  /** ISO time. */
  at: string;
  kind: LogKind;
  text: string;
  /** Battery 0–1 when given. */
  soc?: number;
  lat?: number;
  lon?: number;
  /** Plan gap in minutes at the time, positive means behind. */
  gapMinutes?: number;
  /** The truck's odometer when a linked truck gave a fresh reading. */
  odoMi?: number;
}

const KEY = "cyberrover-log-v1";

export function readLog(storage: Pick<Storage, "getItem"> | null = safeStorage()): LogEntry[] {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is LogEntry => typeof entry?.at === "string" && typeof entry?.text === "string");
  } catch {
    return [];
  }
}

export function appendLog(
  entry: Omit<LogEntry, "id">,
  storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage(),
): LogEntry[] {
  const next = [...readLog(storage), { ...entry, id: `${entry.at}-${Math.random().toString(36).slice(2, 7)}` }];
  try {
    storage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or private mode */
  }
  return next;
}

export function removeLog(id: string, storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()): LogEntry[] {
  const next = readLog(storage).filter((entry) => entry.id !== id);
  try {
    storage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

/** "Thu 17, 2:32 PM: arrived Florence SC, 41%" (Eastern time, the trip's clock). */
export function evrLine(entry: LogEntry): string {
  const date = new Date(entry.at);
  const weekday = date.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" });
  const dayNum = date.toLocaleDateString("en-US", { day: "numeric", timeZone: "America/New_York" });
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const soc = entry.soc != null ? `, ${Math.round(entry.soc * 100)}%` : "";
  const gap =
    entry.gapMinutes == null ? "" : Math.abs(entry.gapMinutes) <= 10 ? " (on plan)" : ` (${entry.gapMinutes > 0 ? "+" : "−"}${Math.abs(entry.gapMinutes)} min)`;
  return `${weekday} ${dayNum}, ${time}: ${entry.text}${soc}${gap}`;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Ask Android to keep this app's data through storage cleanup. Chrome grants it quietly for installed apps. */
export async function requestPersist(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
