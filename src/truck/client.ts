/**
 * Rover's side of the backend Worker: the phone's link to the truck, and the calls it makes.
 * Nothing here runs until a phone link has been opened on this phone.
 */

export interface TruckLink {
  /** The Worker's origin, like https://rover-backend.example.workers.dev */
  base: string;
  token: string;
  truck: string | null;
}

/** Mirrors the Worker's TruckReading. Miles, mph and °F. */
export interface TruckReading {
  state: "online" | "asleep" | "offline" | "unlinked" | "error";
  at: number | null;
  soc: number | null;
  rangeMi: number | null;
  chargeLimit: number | null;
  charging: string | null;
  chargerKw: number | null;
  minutesToLimit: number | null;
  lat: number | null;
  lon: number | null;
  heading: number | null;
  speedMph: number | null;
  shift: string | null;
  odometerMi: number | null;
  outsideF: number | null;
  name: string | null;
  /** The truck's navigation, when a destination is set. */
  routeDest?: string | null;
  routeArrivePct?: number | null;
  routeMinutes?: number | null;
  routeMiles?: number | null;
  note?: string;
}

export interface PendingPair {
  base: string;
  code: string;
}

const KEY = "cyberrover-truck";
const listeners = new Set<() => void>();

export function readLink(): TruckLink | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const link = JSON.parse(raw) as TruckLink;
    return validBase(link.base) && typeof link.token === "string" ? link : null;
  } catch {
    return null;
  }
}

function writeLink(link: TruckLink | null): void {
  try {
    if (link) localStorage.setItem(KEY, JSON.stringify(link));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
  listeners.forEach((fn) => fn());
}

export function subscribeLink(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Only https backends, and never a path or credentials in the base. */
export function validBase(base: unknown): base is string {
  if (typeof base !== "string") return false;
  try {
    const url = new URL(base);
    return url.protocol === "https:" && url.origin === base && !url.username;
  } catch {
    return false;
  }
}

/** Reads a phone link (`#truck=<origin>|<code>`) from the address and clears it, so it isn't saved or shared. */
export function captureFromHash(loc: { hash: string } = location, clear = true): PendingPair | null {
  const m = /^#truck=(.+)$/.exec(loc.hash);
  if (!m) return null;
  if (clear) {
    try {
      history.replaceState(null, "", location.pathname + location.search);
    } catch {
      /* ignore */
    }
  }
  let raw: string;
  try {
    raw = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const bar = raw.lastIndexOf("|");
  if (bar < 0) return null;
  const base = raw.slice(0, bar);
  const code = raw.slice(bar + 1);
  if (!validBase(base) || !/^[A-Za-z0-9_-]{10,100}$/.test(code)) return null;
  return { base, code };
}

async function request<T>(base: string, path: string, init: RequestInit & { token?: string; timeoutMs?: number } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.body) headers.set("content-type", "application/json");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 20_000);
  try {
    const res = await fetch(`${base}${path}`, { ...init, headers, signal: ctrl.signal, cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string; note?: string };
    if (res.status === 401 && init.token) {
      // The backend no longer knows this phone.
      writeLink(null);
      throw new Error("This phone was unlinked from the truck. Open a new phone link to link it again.");
    }
    if (!res.ok) throw new Error(data.error || data.note || `The truck link answered ${res.status}.`);
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw new Error("The truck link didn't answer in time.");
    if (err instanceof TypeError) throw new Error("No signal to reach the truck link.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function pair(pending: PendingPair, name = phoneName()): Promise<TruckLink> {
  const data = await request<{ token: string; truck: string | null }>(pending.base, "/api/pair", {
    method: "POST",
    body: JSON.stringify({ code: pending.code, name }),
  });
  const link = { base: pending.base, token: data.token, truck: data.truck };
  writeLink(link);
  return link;
}

export function fetchTruck(link: TruckLink, wake = false): Promise<TruckReading> {
  return request<TruckReading>(link.base, `/api/truck${wake ? "?wake=1" : ""}`, { token: link.token, timeoutMs: wake ? 45_000 : 20_000 });
}

/** One Supercharger near the truck, as the backend reports it. */
export interface StallSite {
  name: string;
  lat: number;
  lon: number;
  distanceMi: number | null;
  open: number | null;
  total: number | null;
  closed: boolean;
}

export interface StallsReading {
  state: "online" | "asleep" | "offline" | "unlinked" | "capped";
  at: number | null;
  sites: StallSite[];
}

export function fetchStalls(link: TruckLink): Promise<StallsReading> {
  return request<StallsReading>(link.base, "/api/stalls", { token: link.token, timeoutMs: 20_000 });
}

export function sendNav(link: TruckLink, text: string): Promise<{ ok: boolean; note: string }> {
  return request(link.base, "/api/nav", { method: "POST", token: link.token, body: JSON.stringify({ text }), timeoutMs: 50_000 });
}

export interface EtaPost {
  etaAt: number;
  destination: string;
  milesLeft: number | null;
  next: string | null;
  status: "ok" | "watch" | "late";
  statusText: string;
  arrived: boolean;
}

export function postEta(link: TruckLink, eta: EtaPost): Promise<{ ok: boolean }> {
  return request(link.base, "/api/eta", { method: "POST", token: link.token, body: JSON.stringify(eta) });
}

export async function familyLink(link: TruckLink, reset = false): Promise<string> {
  const data = await request<{ url: string }>(link.base, `/api/family-link${reset ? "?reset=1" : ""}`, {
    method: reset ? "POST" : "GET",
    token: link.token,
  });
  return data.url;
}

export async function phoneLink(link: TruckLink): Promise<string> {
  return (await request<{ url: string }>(link.base, "/api/phone-link", { method: "POST", token: link.token })).url;
}

export async function reconnectLink(link: TruckLink): Promise<string> {
  return (await request<{ url: string }>(link.base, "/api/reconnect", { method: "POST", token: link.token })).url;
}

export async function unlink(link: TruckLink): Promise<void> {
  try {
    await request(link.base, "/api/device", { method: "DELETE", token: link.token, timeoutMs: 8000 });
  } catch {
    /* forget locally either way */
  }
  writeLink(null);
}

function phoneName(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const m = /Android [\d.]+; ([^;)]+)/.exec(ua);
  return m ? m[1].trim().slice(0, 40) : "Phone";
}
