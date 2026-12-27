export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export const NWS_HEADERS: HeadersInit = {
  Accept: "application/geo+json",
  "User-Agent": "CyberRover/1.0 (family road trip; https://dukeofatl.github.io)",
};

export async function fetchJson(url: string, init: RequestInit | undefined, fetcher: Fetcher = fetch): Promise<unknown> {
  // A hanging cellular connection must not block every later refresh.
  const timeout = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(15_000) : undefined;
  const response = await fetcher(url, init?.signal || !timeout ? init : { ...init, signal: timeout });
  const path = url.split("?")[0];
  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 280);
    } catch {
      detail = "";
    }
    if (detail.includes("InvalidReferer")) {
      throw new Error(
        "TomTom rejected the referer. This key only works when CyberRover is opened from https://dukeofatl.github.io.",
      );
    }
    throw new Error(`HTTP ${response.status} for ${path}${detail ? `: ${detail}` : ""}`);
  }
  return response.json();
}

export async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}
