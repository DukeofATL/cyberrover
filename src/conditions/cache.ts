/** Last responses, with timestamps. IndexedDB first, localStorage if that fails. */

/** Bump the version whenever a cached result changes shape, so old entries are never read by new code. */
export const CACHE_PREFIX = "cyberrover-conditions-v2";
export const HOUR_MS = 60 * 60 * 1000;

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export interface CacheEntry<T> {
  data: T;
  updatedAt: string;
}

export function memoryStore(seed?: Map<string, string>): KeyValueStore {
  const map = seed ?? new Map<string, string>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async set(key, value) {
      map.set(key, value);
    },
  };
}

export function storageKey(key: string): string {
  return `${CACHE_PREFIX}:${key}`;
}

export function isStale(updatedAt: string | null, now = Date.now(), maxAgeMs = HOUR_MS): boolean {
  if (!updatedAt) return true;
  const then = Date.parse(updatedAt);
  if (!Number.isFinite(then)) return true;
  return now - then >= maxAgeMs;
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CACHE_PREFIX, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("responses")) request.result.createObjectStore("responses");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openDb();
  try {
    const tx = db.transaction("responses", "readonly");
    const value = await idbRequest(tx.objectStore("responses").get(key));
    return typeof value === "string" ? value : null;
  } finally {
    db.close();
  }
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction("responses", "readwrite");
    await idbRequest(tx.objectStore("responses").put(value, key));
  } finally {
    db.close();
  }
}

export interface CacheGlobals {
  indexedDB?: IDBFactory;
  localStorage?: Pick<Storage, "getItem" | "setItem">;
}

/** Prefer IndexedDB. Mirror into localStorage so a later IDB failure still has the last copy. */
export function browserStore(globals?: CacheGlobals): KeyValueStore {
  const idb = globals?.indexedDB ?? (typeof indexedDB === "undefined" ? undefined : indexedDB);
  const ls = globals?.localStorage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  return {
    async get(key) {
      if (idb) {
        try {
          const value = await idbGet(key);
          if (value != null) return value;
        } catch {
          /* localStorage below */
        }
      }
      try {
        return ls?.getItem(storageKey(key)) ?? null;
      } catch {
        return null;
      }
    },
    async set(key, value) {
      let saved = false;
      if (idb) {
        try {
          await idbSet(key, value);
          saved = true;
        } catch {
          saved = false;
        }
      }
      // localStorage is only the fallback: filling it would crowd out the mission log.
      if (saved) return;
      try {
        ls?.setItem(storageKey(key), value);
      } catch {
        throw new Error("conditions cache is unavailable");
      }
    },
  };
}

export async function readCache<T>(store: KeyValueStore, key: string): Promise<CacheEntry<T> | null> {
  const raw = await store.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEntry<T>>;
    if (!parsed || typeof parsed.updatedAt !== "string" || !("data" in parsed)) return null;
    return { data: parsed.data as T, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

export async function writeCache<T>(store: KeyValueStore, key: string, entry: CacheEntry<T>): Promise<void> {
  // Route polylines run to thousands of points and are only needed while a result is built,
  // so the cache keeps each line's two ends.
  const json = JSON.stringify(entry, (name, value) =>
    name === "polyline" && Array.isArray(value) && value.length > 2 ? [value[0], value[value.length - 1]] : value,
  );
  await store.set(key, json);
}
