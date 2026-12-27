import graphJson from "../data/trip-graph.json";
import { choiceNode, type ChoiceDayId, type DayId, type Letter, type PlanInput, type RouteId } from "../engine";
import { legBetween } from "../engine/model";
import type { LatLon } from "./types";

export interface GraphNode {
  id: string;
  name: string;
  type: string;
  lat: number;
  lon: number;
  address?: string;
  notes?: string;
  phone?: string;
  kw?: number;
  stalls?: number;
}

export interface StopDetail {
  name: string;
  route_mile: number;
  arrive_soc: number;
  charge_to_soc: number;
  supercharge_info_id?: number;
}

export interface GraphLegRecord {
  id: string;
  from: string;
  to: string;
  miles: number;
  base_minutes: number;
  planned_stops_detail: { base: StopDetail[]; cold: StopDetail[] };
}

interface GraphFile {
  nodes: GraphNode[];
  legs: GraphLegRecord[];
}

const graph = graphJson as GraphFile;
const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
const legs = new Map(graph.legs.map((leg) => [leg.id, leg]));

export function nodeById(id: string): GraphNode {
  const node = nodes.get(id);
  if (!node) throw new Error(`No node ${id}`);
  return node;
}

export function maybeNode(id: string | null | undefined): GraphNode | undefined {
  return id ? nodes.get(id) : undefined;
}

export function nodePoint(id: string): LatLon {
  const node = nodeById(id);
  return { lat: node.lat, lon: node.lon };
}

/** The leg record, swapped for its Tappan Zee version when the route is BYPASS. */
export function legRecord(id: string, route: RouteId = "I95", fixes = false): GraphLegRecord | undefined {
  const record = legs.get(id);
  if (!record || (route === "I95" && !fixes)) return record;
  return legBetween(record.from, record.to, route, fixes) as GraphLegRecord;
}

export function chargerNodes(): GraphNode[] {
  return graph.nodes.filter((node) => node.type === "charger");
}

export function placeIndex(): { point: LatLon; name: string }[] {
  return graph.nodes
    .filter((node) => node.type !== "charger")
    .map((node) => ({ point: { lat: node.lat, lon: node.lon }, name: node.name }));
}

export function optionChain(day: ChoiceDayId, letter: Letter, input: PlanInput, asDay: DayId = day): string[] {
  const wed = asDay === "WED" ? choiceNode("WED", letter, input.model) : choiceNode("WED", input.selections.WED, input.model);
  const thu = asDay === "THU" ? choiceNode("THU", letter, input.model) : choiceNode("THU", input.selections.THU, input.model);
  const mon = asDay === "MON" ? choiceNode("MON", letter, input.model) : choiceNode("MON", input.selections.MON, input.model);
  const tue = asDay === "TUE" ? choiceNode("TUE", letter, input.model) : choiceNode("TUE", input.selections.TUE, input.model);
  switch (asDay) {
    case "WED":
      return ["ORIGIN", wed];
    case "THU":
      return [choiceNode("WED", input.selections.WED, input.model), "FLORENCE", thu];
    case "FRI":
      return [thu, "DEST"];
    case "MON":
      return ["DEST", mon];
    case "TUE":
      return [choiceNode("MON", input.selections.MON, input.model), tue];
    case "WEDR":
      return [tue, "ORIGIN"];
  }
}

export function chainsForPlan(input: PlanInput): Record<DayId, string[]> {
  return {
    WED: optionChain("WED", input.selections.WED, input),
    THU: optionChain("THU", input.selections.THU, input),
    FRI: optionChain("WED", input.selections.WED, input, "FRI"),
    MON: optionChain("MON", input.selections.MON, input),
    TUE: optionChain("TUE", input.selections.TUE, input),
    WEDR: optionChain("WED", input.selections.WED, input, "WEDR"),
  };
}

export function legId(from: string, to: string): string {
  return `${from}>${to}`;
}
