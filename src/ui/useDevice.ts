import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLon } from "../conditions/types";

export interface GpsState {
  on: boolean;
  point: LatLon | null;
  accuracyMeters: number | null;
  at: number | null;
  error: string | null;
}

/**
 * Phone GPS while the app is open. Android stops reporting when the screen is off,
 * so tracking pairs with the screen-awake lock below.
 */
const TRACK_KEY = "cyberrover-tracking";

function rememberTracking(on: boolean): void {
  try {
    localStorage.setItem(TRACK_KEY, on ? "on" : "off");
  } catch {
    /* private mode */
  }
}

export function useGps(): GpsState & { start: () => void; stop: () => void } {
  const [state, setState] = useState<GpsState>({ on: false, point: null, accuracyMeters: null, at: null, error: null });
  const watchRef = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (watchRef.current != null && typeof navigator !== "undefined") navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    rememberTracking(false);
    setState((s) => ({ ...s, on: false }));
  }, []);

  const start = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setState((s) => ({ ...s, error: "This browser has no location access." }));
      return;
    }
    if (watchRef.current != null) return;
    rememberTracking(true);
    setState((s) => ({ ...s, on: true, error: null }));
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) =>
        setState({
          on: true,
          point: { lat: pos.coords.latitude, lon: pos.coords.longitude },
          accuracyMeters: pos.coords.accuracy,
          at: pos.timestamp,
          error: null,
        }),
      (err) => setState((s) => ({ ...s, error: err.code === 1
              ? "Location permission was denied. Allow it for Rover in Chrome's site settings."
              : err.code === 3
                ? "No location fix yet. Rover keeps trying."
                : "Location isn't available right now. Rover keeps trying."
 })),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 60_000 },
    );
  }, []);

  // Android can close the app mid-drive; tracking picks up again on reopen if it was on.
  useEffect(() => {
    let resume = false;
    try {
      resume = localStorage.getItem(TRACK_KEY) === "on";
    } catch {
      resume = false;
    }
    if (resume) start();
    return () => {
      if (watchRef.current != null && typeof navigator !== "undefined") navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    };
  }, [start]);
  return { ...state, start, stop };
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
}

/** Keeps the screen on while wanted. Chrome drops the lock when the app is hidden, so it is re-requested on return. */
export function useWakeLock(wanted: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };
    const acquire = async () => {
      try {
        if (!nav.wakeLock || document.visibilityState !== "visible") return;
        sentinel = await nav.wakeLock.request("screen");
        // Chrome can drop the lock on its own (battery saver, tab switch); show that honestly.
        sentinel.addEventListener?.("release", () => {
          if (!cancelled) setHeld(false);
        });
        if (cancelled) {
          void sentinel.release().catch(() => undefined);
          return;
        }
        setHeld(true);
      } catch {
        setHeld(false);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
      setHeld(false);
    };
  }, [wanted]);
  return held;
}

/** Minute clock for "now" readouts. */
export function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}
