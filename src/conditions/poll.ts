import { HOUR_MS, isStale, readCache, writeCache, type CacheEntry, type KeyValueStore } from "./cache";

export interface PollSnapshot<T> {
  data: T | null;
  updatedAt: string | null;
  stale: boolean;
  error: string | null;
}

export function snapshotFrom<T>(entry: CacheEntry<T> | null, error: string | null, now: number): PollSnapshot<T> {
  const updatedAt = entry?.updatedAt ?? null;
  return {
    data: entry?.data ?? null,
    updatedAt,
    stale: isStale(updatedAt, now, HOUR_MS),
    error,
  };
}

/**
 * Cache, then refresh when the copy is an hour old.
 * `tick` is the hourly timer while the screen is open.
 * `onFocus` refreshes only when the copy is stale or missing, so flipping
 * back to the app does not hammer TomTom.
 */
export class ConditionsPoller<T> {
  snapshot: PollSnapshot<T>;
  private entry: CacheEntry<T> | null = null;
  private error: string | null = null;
  private stopped = false;
  private inflight: Promise<void> | null = null;

  constructor(
    private opts: {
      key: string;
      load: () => Promise<T>;
      store: KeyValueStore;
      now?: () => number;
      onChange?: (snapshot: PollSnapshot<T>) => void;
    },
  ) {
    this.snapshot = snapshotFrom<T>(null, null, this.now());
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  private emit(error: string | null) {
    this.error = error;
    this.snapshot = snapshotFrom(this.entry, error, this.now());
    this.opts.onChange?.(this.snapshot);
  }

  async start(): Promise<void> {
    const cached = await readCache<T>(this.opts.store, this.opts.key);
    if (this.stopped) return;
    if (cached) {
      this.entry = cached;
      this.emit(null);
    }
    if (!cached || this.snapshot.stale) await this.refresh();
  }

  refresh(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.inflight) return this.inflight;
    this.inflight = this.run().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async run(): Promise<void> {
    try {
      const data = await this.opts.load();
      if (this.stopped) return;
      this.entry = { data, updatedAt: new Date(this.now()).toISOString() };
      await writeCache(this.opts.store, this.opts.key, this.entry);
      this.emit(null);
    } catch (error) {
      if (this.stopped) return;
      this.emit(error instanceof Error ? error.message : String(error));
    }
  }

  onFocus(): Promise<void> {
    this.snapshot = snapshotFrom(this.entry, this.error, this.now());
    this.opts.onChange?.(this.snapshot);
    if (this.snapshot.stale || this.snapshot.data == null) return this.refresh();
    return Promise.resolve();
  }

  /** Hourly refresh while the hook is mounted. */
  tick(): Promise<void> {
    return this.refresh();
  }

  stop(): void {
    this.stopped = true;
  }
}
