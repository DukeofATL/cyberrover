import { dayScenario, type RouteId, type ScenarioId, type TripPlan } from "../engine";
import { chargerNodes, legRecord, type GraphNode, type StopDetail } from "./graph";
import { haversine } from "./geo";

export const BACKUP_RADIUS_MILES = 25;
export const LOW_SOC = 0.15;
/** Treat a charger inside this radius as the same site, not a backup. */
const SAME_SITE_MILES = 0.6;

export interface BackupCharger {
  id: string;
  name: string;
  miles: number;
  lat: number;
  lon: number;
}

export interface ChargeConfidence {
  legId: string;
  name: string;
  arriveSoc: number | null;
  lowSoc: boolean;
  backup: BackupCharger | null;
}

export interface ChargerReport {
  stops: ChargeConfidence[];
  lowSocCount: number;
}

function norm(name: string): string {
  return name.toLowerCase().replace(/^supercharger\s+/, "").trim();
}

function detailRows(legId: string, scenario: ScenarioId, route?: RouteId, fixes = false): StopDetail[] {
  const leg = legRecord(legId, route, fixes);
  if (!leg) return [];
  return scenario === "COLD" ? leg.planned_stops_detail.cold : leg.planned_stops_detail.base;
}

function matchNode(stop: StopDetail): GraphNode | undefined {
  const chargers = chargerNodes();
  if (stop.supercharge_info_id != null) {
    const byId = chargers.find((node) => node.id === `SC_${stop.supercharge_info_id}`);
    if (byId) return byId;
  }
  const wanted = norm(stop.name);
  return chargers.find((node) => norm(node.name) === wanted || norm(node.name).endsWith(wanted));
}

export function nearestBackup(node: GraphNode | undefined, fallbackName: string): BackupCharger | null {
  const origin = node ?? chargerNodes().find((item) => norm(item.name) === norm(fallbackName) || norm(item.name).endsWith(norm(fallbackName)));
  if (!origin) return null;
  let best: BackupCharger | null = null;
  for (const charger of chargerNodes()) {
    if (charger.id === origin.id) continue;
    const miles = haversine(origin, charger);
    if (miles <= SAME_SITE_MILES || miles > BACKUP_RADIUS_MILES) continue;
    if (!best || miles < best.miles) {
      best = { id: charger.id, name: charger.name, miles, lat: charger.lat, lon: charger.lon };
    }
  }
  return best;
}

/**
 * For each enroute charge stop on the plan, the nearest other Supercharger
 * inside 25 miles (the graph is the supercharge.info extract) and a flag
 * when arrival state of charge is under 15%.
 */
export function chargerConfidence(plan: TripPlan): ChargerReport {
  const stops: ChargeConfidence[] = [];
  const seen = new Set<string>();
  for (const day of plan.days) {
    for (const stop of day.stops) {
      if (stop.kind !== "enroute") continue;
      const key = `${stop.legId}|${stop.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const scenario: ScenarioId = dayScenario(plan.input, day.id);
      const detail = detailRows(stop.legId, scenario, plan.input.route, plan.input.model === "ROVER").find((row) => row.name === stop.name);
      const node = detail ? matchNode(detail) : undefined;
      const named = node ?? chargerNodes().find((item) => norm(item.name).includes(norm(stop.name)));
      const arriveSoc = detail?.arrive_soc ?? null;
      stops.push({
        legId: stop.legId,
        name: stop.name,
        arriveSoc,
        lowSoc: arriveSoc != null && arriveSoc < LOW_SOC,
        backup: nearestBackup(named, stop.name),
      });
    }
  }
  return { stops, lowSocCount: stops.filter((stop) => stop.lowSoc).length };
}
