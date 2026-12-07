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

/** "EVR 14:32 ARRIVED FLORENCE 41%" style line. */
export function evrLine(entry: LogEntry): string {
  const date = new Date(entry.at);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const soc = entry.soc != null ? ` ${Math.round(entry.soc * 100)}%` : "";
  return `${hh}:${mm} ${entry.kind.toUpperCase()} ${entry.text.toUpperCase()}${soc}`;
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
