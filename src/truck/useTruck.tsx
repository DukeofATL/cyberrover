import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { captureFromHash, fetchTruck, pair, readLink, sendNav, subscribeLink, type PendingPair, type TruckLink, type TruckReading } from "./client";

const POLL_MS = 2 * 60_000;
const LAST_KEY = "cyberrover-truck-last";

export interface TruckState {
  link: TruckLink | null;
  reading: TruckReading | null;
  error: string | null;
  busy: boolean;
  pending: PendingPair | null;
  refresh: (wake?: boolean) => Promise<void>;
  confirmPair: () => Promise<void>;
  dismissPair: () => void;
  /** Sends a stop to the truck. Resolves false when there's no link, so callers can fall back to the share sheet. */
  send: (text: string) => Promise<{ ok: boolean; note: string } | null>;
}

const TruckContext = createContext<TruckState | null>(null);

export function useTruck(): TruckState | null {
  return useContext(TruckContext);
}

function readLast(): TruckReading | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    return raw ? (JSON.parse(raw) as TruckReading) : null;
  } catch {
    return null;
  }
}

/**
 * Keeps the truck's reading fresh: every two minutes while the screen is on and tracking or drive mode is on,
 * and once when Rover opens. A sleeping truck is never woken unless someone asks.
 */
export function useTruckState(active: boolean): TruckState {
  const link = useSyncExternalStore(subscribeLink, readLinkCached, () => null);
  const [reading, setReading] = useState<TruckReading | null>(() => (readLink() ? readLast() : null));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingPair | null>(() => (typeof location !== "undefined" ? captureFromHash() : null));
  const inflight = useRef(false);

  const refresh = useCallback(
    async (wake = false) => {
      const current = readLink();
      if (!current || inflight.current) return;
      inflight.current = true;
      setBusy(true);
      try {
        const next = await fetchTruck(current, wake);
        setReading(next);
        setError(null);
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify(next));
        } catch {
          /* private mode */
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "The truck didn't answer.");
      } finally {
        inflight.current = false;
        setBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!link) {
      setReading(null);
      return;
    }
    void refresh();
  }, [link, refresh]);

  useEffect(() => {
    if (!link || !active) return;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [link, active, refresh]);

  const confirmPair = useCallback(async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await pair(pending);
      setPending(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Linking didn't work.");
      setPending(null);
    } finally {
      setBusy(false);
    }
  }, [pending]);

  const send = useCallback(async (text: string) => {
    const current = readLink();
    if (!current) return null;
    try {
      return await sendNav(current, text);
    } catch (err) {
      return { ok: false, note: err instanceof Error ? err.message : "The truck didn't take it." };
    }
  }, []);

  return { link, reading, error, busy, pending, refresh, confirmPair, dismissPair: () => setPending(null), send };
}

export function TruckProvider({ value, children }: { value: TruckState; children: ReactNode }) {
  return <TruckContext.Provider value={value}>{children}</TruckContext.Provider>;
}

// useSyncExternalStore needs a stable snapshot between changes.
let cachedRaw: string | null | undefined;
let cachedLink: TruckLink | null = null;
function readLinkCached(): TruckLink | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem("cyberrover-truck");
  } catch {
    raw = null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedLink = readLink();
  }
  return cachedLink;
}
