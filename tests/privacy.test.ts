import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import graph from "../src/data/trip-graph.json";

const root = join(import.meta.dirname, "..");
// Character codes so this file does not store the old home address as text.
const forbidden = [
  [87, 105, 108, 100, 119, 111, 111, 100],
  [51, 51, 52, 52, 50],
  [50, 54, 46, 51, 50, 52, 54, 56, 49],
  [45, 56, 48, 46, 49, 50, 57, 55, 55, 50],
  [49, 56, 55, 51, 32, 87, 105, 108, 100, 119, 111, 111, 100],
].map((codes) => String.fromCharCode(...codes));

function files(dir: string): string[] {
  const skip = new Set(["node_modules", "dist", ".git"]);
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...files(path));
    else out.push(path);
  }
  return out;
}

describe("home address privacy", () => {
  it("stores the origin as Home in Deerfield Beach with rounded coordinates", () => {
    const origin = graph.nodes.find((node) => node.id === "ORIGIN");
    expect(origin?.name).toBe("Home");
    expect(origin?.address).toBe("Home (Deerfield Beach, FL)");
    expect(origin?.lat).toBe(26.32);
    expect(origin?.lon).toBe(-80.13);
  });

  it("keeps the street address, ZIP, and exact home coordinates out of the repo", () => {
    const hits: string[] = [];
    for (const path of files(root)) {
      const text = readFileSync(path);
      for (const needle of forbidden) {
        if (text.includes(Buffer.from(needle))) hits.push(`${path}: ${needle}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
