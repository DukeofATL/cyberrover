import { describe, expect, it } from "vitest";
import { browserStore, isStale, memoryStore, readCache, storageKey, writeCache } from "../../src/conditions/cache";

describe("conditions cache", () => {
  it("round-trips a timestamped response", async () => {
    const store = memoryStore();
    await writeCache(store, "traffic", { data: { ok: true }, updatedAt: "2026-12-16T17:00:00.000Z" });
    const entry = await readCache<{ ok: boolean }>(store, "traffic");
    expect(entry?.data.ok).toBe(true);
    expect(entry?.updatedAt).toBe("2026-12-16T17:00:00.000Z");
  });

  it("treats an hour-old copy as stale and a fresh copy as current", () => {
    const now = Date.parse("2026-12-16T18:00:00.000Z");
    expect(isStale("2026-12-16T16:59:00.000Z", now)).toBe(true);
    expect(isStale("2026-12-16T17:30:00.000Z", now)).toBe(false);
    expect(isStale(null, now)).toBe(true);
  });

  it("falls back to localStorage when IndexedDB is missing", async () => {
    const saved = new Map<string, string>();
    const store = browserStore({
      localStorage: {
        getItem: (key) => saved.get(key) ?? null,
        setItem: (key, value) => {
          saved.set(key, value);
        },
      },
    });
    await store.set("stops", "{\"data\":1,\"updatedAt\":\"2026-12-16T17:00:00.000Z\"}");
    expect(saved.get(storageKey("stops"))).toContain("2026-12-16");
    expect(await store.get("stops")).toContain("\"data\":1");
  });

  it("ignores a corrupt cache entry", async () => {
    const store = memoryStore();
    await store.set("bad", "not-json");
    expect(await readCache(store, "bad")).toBeNull();
  });
});
