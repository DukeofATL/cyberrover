import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlanInput, TripPlan } from "../engine";
import { browserStore, HOUR_MS, type KeyValueStore } from "./cache";
import { chargerConfidence, type ChargerReport } from "./chargers";
import { buildCorridor, type CorridorLeg, type CorridorReport } from "./corridor";
import { decisionDeadlines, type DecisionReport } from "./decisions";
import { setManualEta } from "./eta";
import { buildLivePlan, type LivePlanResult } from "./live";
import { ConditionsPoller, type PollSnapshot } from "./poll";
import type { ConditionsState } from "./types";
import { forecastStops, type StopQuery, type StopWeatherReport } from "./weather";
import { fetchTraffic, type TrafficLegQuery, type TrafficReport } from "./tomtom";

const MANUAL_KEY = "cyberrover-conditions:manual-eta";

function emptySnapshot<T>(): PollSnapshot<T> {
  return { data: null, updatedAt: null, stale: true, error: null };
}

/**
 * Read the last response immediately, refresh when it is an hour old,
 * and refresh again on the hour while this hook is mounted.
 * Focusing the app refreshes only if that copy is stale.
 */
export function useConditionsResource<T>(
  key: string | null,
  load: () => Promise<T>,
  store?: KeyValueStore,
): ConditionsState<T> {
  const [snapshot, setSnapshot] = useState<PollSnapshot<T>>(emptySnapshot);
  const loadRef = useRef(load);
  loadRef.current = load;
  const pollerRef = useRef<ConditionsPoller<T> | null>(null);

  useEffect(() => {
    if (!key) {
      pollerRef.current = null;
      setSnapshot(emptySnapshot());
      return;
    }
    const poller = new ConditionsPoller<T>({
      key,
      load: () => loadRef.current(),
      store: store ?? browserStore(),
      onChange: setSnapshot,
    });
    pollerRef.current = poller;
    const interval = setInterval(() => poller.tick(), HOUR_MS);
    const onFocus = () => poller.onFocus();
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") poller.onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    void poller.start();
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      poller.stop();
      if (pollerRef.current === poller) pollerRef.current = null;
    };
  }, [key, store]);

  const refresh = useCallback(() => {
    void pollerRef.current?.refresh();
  }, []);

  return { ...snapshot, refresh };
}

export function useTraffic(legs: TrafficLegQuery[] | null): ConditionsState<TrafficReport> {
  const key = legs && legs.length > 0 ? `traffic:${legs.map((leg) => `${leg.id}@${leg.departAt}`).join("|")}` : null;
  return useConditionsResource(key, () => fetchTraffic(legs ?? []));
}

export function useStopWeather(stops: StopQuery[] | null, options?: { baby?: boolean }): ConditionsState<StopWeatherReport> {
  const baby = options?.baby ?? false;
  const key =
    stops && stops.length > 0 ? `stops:${baby ? "baby" : "adult"}:${stops.map((stop) => `${stop.id}@${stop.eta}`).join("|")}` : null;
  return useConditionsResource(key, () => forecastStops(stops ?? [], { baby }));
}

export function useCorridorWeather(
  legs: CorridorLeg[] | null,
  options?: { baselineEff?: number },
): ConditionsState<CorridorReport> {
  const baselineEff = options?.baselineEff ?? 2.3;
  const key =
    legs && legs.length > 0
      ? `corridor:${baselineEff}:${legs.map((leg) => `${leg.id}@${leg.departAt}@${leg.durationMinutes}`).join("|")}`
      : null;
  return useConditionsResource(key, () => buildCorridor(legs ?? [], { baselineEff }));
}

function useStamp(signature: string): { updatedAt: string | null; refresh: () => void } {
  const [seen, setSeen] = useState(signature);
  const [updatedAt, setUpdatedAt] = useState<string | null>(signature ? new Date().toISOString() : null);
  if (signature !== seen) {
    setSeen(signature);
    setUpdatedAt(signature ? new Date().toISOString() : null);
  }
  const refresh = useCallback(() => {
    if (signature) setUpdatedAt(new Date().toISOString());
  }, [signature]);
  return { updatedAt, refresh };
}

export function useChargerConfidence(plan: TripPlan | null): ConditionsState<ChargerReport> {
  const signature = plan
    ? `${plan.input.scenario}|${(plan.input.coldDays ?? []).join(",")}|${plan.days.map((day) => `${day.id}:${day.minSoc}:${day.stops.map((stop) => stop.name).join("~")}`).join(";")}`
    : "";
  const planRef = useRef(plan);
  planRef.current = plan;
  const data = useMemo(() => (planRef.current ? chargerConfidence(planRef.current) : null), [signature]);
  const stamp = useStamp(signature);
  return { data, updatedAt: stamp.updatedAt, stale: data == null, error: null, refresh: stamp.refresh };
}

export function useDecisionDeadlines(
  input: PlanInput | null,
  plan: TripPlan | null,
  options?: { polylines?: Record<string, { lat: number; lon: number }[]>; legMinutes?: Record<string, number> },
): ConditionsState<DecisionReport> {
  const poly = options?.polylines
    ? Object.entries(options.polylines)
        .map(([id, line]) => `${id}:${line.length}`)
        .join("|")
    : "";
  const minutes = options?.legMinutes ? JSON.stringify(options.legMinutes) : "";
  const signature =
    input && plan
      ? `${JSON.stringify(input.selections)}|${JSON.stringify(input.departures)}|${plan.days.map((day) => day.arriveAbs.likely).join(",")}|${poly}|${minutes}`
      : "";
  const inputRef = useRef(input);
  const planRef = useRef(plan);
  const optionsRef = useRef(options);
  inputRef.current = input;
  planRef.current = plan;
  optionsRef.current = options;
  const data = useMemo(() => {
    const currentInput = inputRef.current;
    const currentPlan = planRef.current;
    if (!currentInput || !currentPlan) return null;
    return decisionDeadlines(currentInput, currentPlan, optionsRef.current);
  }, [signature]);
  const stamp = useStamp(signature);
  return { data, updatedAt: stamp.updatedAt, stale: data == null, error: null, refresh: stamp.refresh };
}

export interface LivePlanState extends ConditionsState<LivePlanResult> {
  manualEta: Record<string, number>;
  setManualEta: (legId: string, minutes: number | null) => void;
}

function readManual(): Record<string, number> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(MANUAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === "number" && value > 0) out[id] = value;
    }
    return out;
  } catch {
    return {};
  }
}

export function useLivePlan(input: PlanInput | null): LivePlanState {
  const [manualEta, setManual] = useState<Record<string, number>>({});
  useEffect(() => {
    setManual(readManual());
  }, []);
  const update = useCallback((legId: string, minutes: number | null) => {
    setManual((current) => {
      const next = setManualEta(current, legId, minutes);
      try {
        localStorage.setItem(MANUAL_KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  }, []);
  const manualKey = JSON.stringify(manualEta);
  const inputKey = input ? JSON.stringify(input) : null;
  const rawKey = inputKey ? `live:${inputKey}:${manualKey}` : null;
  // Settle for two seconds before fetching, so dragging a slider or typing minutes doesn't fire a burst of requests.
  const [key, setKey] = useState(rawKey);
  useEffect(() => {
    if (rawKey === key) return;
    const id = setTimeout(() => setKey(rawKey), 2000);
    return () => clearTimeout(id);
  }, [rawKey, key]);
  const state = useConditionsResource(key, () => buildLivePlan(input as PlanInput, manualEta));
  return { ...state, manualEta, setManualEta: update };
}
