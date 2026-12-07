import { describe, expect, it, vi } from "vitest";
import { memoryStore } from "../../src/conditions/cache";
import { ConditionsPoller } from "../../src/conditions/poll";
import { useChargerConfidence, useLivePlan, useTraffic } from "../../src/conditions/hooks";

describe("refresh policy", () => {
  it("shows a fresh cache and does not fetch again until the hour or a stale focus", async () => {
    const store = memoryStore();
    const now = new Date("2026-12-16T18:00:00.000Z").getTime();
    await store.set(
      "traffic",
      JSON.stringify({ data: { legs: [1] }, updatedAt: "2026-12-16T17:30:00.000Z" }),
    );
    const load = vi.fn(async () => ({ legs: [2] }));
    const poller = new ConditionsPoller({ key: "traffic", load, store, now: () => now });
    await poller.start();
    expect(load).not.toHaveBeenCalled();
    expect(poller.snapshot.data).toEqual({ legs: [1] });
    expect(poller.snapshot.stale).toBe(false);
    expect(poller.snapshot.error).toBeNull();
    poller.onFocus();
    expect(load).not.toHaveBeenCalled();
  });

  it("refreshes a stale cache on start and on focus, and every hour while open", async () => {
    const store = memoryStore();
    let now = Date.parse("2026-12-16T18:00:00.000Z");
    await store.set(
      "traffic",
      JSON.stringify({ data: { legs: [1] }, updatedAt: "2026-12-16T16:00:00.000Z" }),
    );
    const load = vi.fn(async () => ({ legs: [2] }));
    const poller = new ConditionsPoller({ key: "traffic", load, store, now: () => now });
    await poller.start();
    expect(load).toHaveBeenCalledTimes(1);
    expect(poller.snapshot.data).toEqual({ legs: [2] });
    expect(poller.snapshot.stale).toBe(false);
    expect(poller.snapshot.updatedAt).toBe("2026-12-16T18:00:00.000Z");

    now += 61 * 60 * 1000;
    await poller.onFocus();
    expect(load).toHaveBeenCalledTimes(2);

    await poller.tick();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("keeps the last good copy when a refresh fails", async () => {
    const store = memoryStore();
    const now = Date.parse("2026-12-16T18:00:00.000Z");
    await store.set(
      "traffic",
      JSON.stringify({ data: { legs: [1] }, updatedAt: "2026-12-16T16:00:00.000Z" }),
    );
    const load = vi.fn(async () => {
      throw new Error("offline");
    });
    const poller = new ConditionsPoller({ key: "traffic", load, store, now: () => now });
    await poller.start();
    expect(poller.snapshot.data).toEqual({ legs: [1] });
    expect(poller.snapshot.error).toBe("offline");
    expect(poller.snapshot.stale).toBe(true);
  });
});

describe("hooks module", () => {
  it("exports the hooks the UI will mount", () => {
    expect(typeof useTraffic).toBe("function");
    expect(typeof useLivePlan).toBe("function");
    expect(typeof useChargerConfidence).toBe("function");
  });
});
