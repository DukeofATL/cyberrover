export type {
  BBox,
  ConditionsState,
  EtaSource,
  ForecastSource,
  JacketLevel,
  LatLon,
  PrecipKind,
  WeatherSeverity,
} from "./types";

export { API_LIMITS, DEFAULT_TOMTOM_KEY, tomtomKey, TOMTOM_ORIGIN } from "./env";
export { HOUR_MS, browserStore, isStale, memoryStore, readCache, writeCache } from "./cache";
export { formatOffsetISO, tripInstant, zonedTime, TIME_ZONE } from "./time";
export { googleMapsUrl, legLinks, wazeUrl } from "./links";
export { pickMinutes, setManualEta } from "./eta";
export {
  fetchTraffic,
  incidentsNearRoute,
  legTrafficFromSummary,
  parseRoute,
  INCIDENT_RADIUS_MILES,
} from "./tomtom";
export type { LegTraffic, RouteIncident, TrafficLegQuery, TrafficReport } from "./tomtom";
export {
  classifyText,
  classifyWmo,
  dogNotes,
  feelsLikeF,
  forecastStops,
  jacketLevel,
  paddingFor,
  rainGear,
  weatherAt,
  BASE_EFF_MI_PER_KWH,
  COLD_EFF_MI_PER_KWH,
  COLD_TEMP_F,
} from "./weather";
export type { StopForecast, StopQuery, StopWeatherReport } from "./weather";
export { buildCorridor, effectsForLeg, mergeBands, SAMPLE_MILES } from "./corridor";
export type { CorridorLeg, CorridorReport, CorridorSample, LegWeatherEffect, WeatherBand } from "./corridor";
export { composeAdjustments, resolveLivePlan } from "./resolve";
export type { LiveLegDuration } from "./resolve";
export { chargerConfidence, nearestBackup, BACKUP_RADIUS_MILES, LOW_SOC } from "./chargers";
export type { ChargeConfidence, ChargerReport } from "./chargers";
export { decisionDeadlines } from "./decisions";
export type { DecisionDeadline, DecisionReport, LateArrival } from "./decisions";
export { buildLivePlan } from "./live";
export type { LivePlanResult } from "./live";
export { ConditionsPoller } from "./poll";
export {
  useChargerConfidence,
  useConditionsResource,
  useCorridorWeather,
  useDecisionDeadlines,
  useLivePlan,
  useStopWeather,
  useTraffic,
} from "./hooks";
export type { LivePlanState } from "./hooks";
