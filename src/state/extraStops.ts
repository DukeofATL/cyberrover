import { useCallback, useState } from "react";
import type { ExtraStop } from "../engine/model";

const KEY = "cyberrover-extra-stops-v1";

export function readExtraStops(): ExtraStop[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as ExtraStop[]) : [];
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s.mile === "number" && typeof s.minutes === "number") : [];
  } catch {
    return [];
  }
}

function save(list: ExtraStop[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage can be full or blocked; the stop still counts for this session.
  }
}

/** Stops added on the road with the Add a stop button, kept on this phone. */
export function useExtraStops(): { stops: ExtraStop[]; add: (stop: Omit<ExtraStop, "id">) => void; remove: (id: string) => void } {
  const [stops, setStops] = useState<ExtraStop[]>(() => readExtraStops());
  const add = useCallback((stop: Omit<ExtraStop, "id">) => {
    setStops((list) => {
      const next = [...list, { ...stop, id: `x${Date.now().toString(36)}` }];
      save(next);
      return next;
    });
  }, []);
  const remove = useCallback((id: string) => {
    setStops((list) => {
      const next = list.filter((s) => s.id !== id);
      save(next);
      return next;
    });
  }, []);
  return { stops, add, remove };
}
