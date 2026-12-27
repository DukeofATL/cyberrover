import { FLEET_BASE, K, SCOPES, TOKEN_URL, doFetch, type Env } from "./env";
import { nyDay } from "./util";

export interface Creds {
  clientId: string;
  clientSecret: string;
}

export interface Tokens {
  access: string;
  refresh: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
}

export interface Vehicle {
  vin: string;
  name: string;
}

/** What Rover gets back. Distances in miles, speeds in mph, temperatures in °F. */
export interface TruckReading {
  state: "online" | "asleep" | "offline" | "unlinked" | "error";
  /** When the truck took the reading, epoch ms. */
  at: number | null;
  soc: number | null;
  rangeMi: number | null;
  chargeLimit: number | null;
  charging: "Charging" | "Complete" | "Stopped" | "Disconnected" | "Starting" | "NoPower" | string | null;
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

/** A plain error with a message meant for the person, and the HTTP status Rover should see. */
export class RoverError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export async function getCreds(env: Env): Promise<Creds | null> {
  if (env.TESLA_CLIENT_ID && env.TESLA_CLIENT_SECRET) {
    return { clientId: env.TESLA_CLIENT_ID, clientSecret: env.TESLA_CLIENT_SECRET };
  }
  return env.ROVER_KV.get<Creds>(K.creds, "json");
}

async function tokenRequest(env: Env, body: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await doFetch(env)(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const why = typeof data.error_description === "string" ? data.error_description : typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
    throw new RoverError(`Tesla sign-in refused: ${why}`, res.status === 401 ? 401 : 502);
  }
  return data;
}

export async function partnerToken(env: Env, creds: Creds): Promise<string> {
  const data = await tokenRequest(env, {
    grant_type: "client_credentials",
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    audience: FLEET_BASE,
    scope: SCOPES,
  });
  return String(data.access_token);
}

/** One-time: tells Tesla this Worker's domain owns the app, so the truck accepts it. */
export async function registerPartner(env: Env, domain: string): Promise<void> {
  const creds = await getCreds(env);
  if (!creds) throw new RoverError("Add the Tesla app's client ID and secret first.", 400);
  const token = await partnerToken(env, creds);
  const res = await doFetch(env)(`${FLEET_BASE}/api/1/partner_accounts`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ domain }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new RoverError(`Tesla didn't accept the registration (HTTP ${res.status}). ${text.slice(0, 300)}`);
  }
  await env.ROVER_KV.put(K.registered, JSON.stringify({ domain, at: Date.now() }));
}

function toTokens(data: Record<string, unknown>, now: number): Tokens {
  const expiresIn = Number(data.expires_in ?? 28800);
  return {
    access: String(data.access_token),
    refresh: String(data.refresh_token),
    // Refresh five minutes early.
    expiresAt: now + (expiresIn - 300) * 1000,
  };
}

export async function exchangeCode(env: Env, code: string, redirectUri: string, now = Date.now()): Promise<Tokens> {
  const creds = await getCreds(env);
  if (!creds) throw new RoverError("Add the Tesla app's client ID and secret first.", 400);
  const data = await tokenRequest(env, {
    grant_type: "authorization_code",
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    code,
    audience: FLEET_BASE,
    redirect_uri: redirectUri,
  });
  const tokens = toTokens(data, now);
  await env.ROVER_KV.put(K.tokens, JSON.stringify(tokens));
  return tokens;
}

/** A live access token, refreshed when it's close to expiring. Refresh tokens are single-use, so the new one is saved at once. */
export async function accessToken(env: Env, now = Date.now()): Promise<string> {
  const tokens = await env.ROVER_KV.get<Tokens>(K.tokens, "json");
  if (!tokens) throw new RoverError("The truck isn't linked yet.", 409);
  if (tokens.expiresAt > now) return tokens.access;
  const creds = await getCreds(env);
  if (!creds) throw new RoverError("The Tesla app's client ID is missing.", 409);
  const data = await tokenRequest(env, {
    grant_type: "refresh_token",
    client_id: creds.clientId,
    refresh_token: tokens.refresh,
  });
  const next = toTokens(data, now);
  await env.ROVER_KV.put(K.tokens, JSON.stringify(next));
  return next.access;
}

async function fleet(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken(env);
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init.body) headers.set("content-type", "application/json");
  return doFetch(env)(`${FLEET_BASE}${path}`, { ...init, headers });
}

/** Picks the Cybertruck when the account has more than one car (Cybertruck VINs start 7G2). */
export async function chooseVehicle(env: Env): Promise<Vehicle> {
  const res = await fleet(env, "/api/1/vehicles");
  if (!res.ok) throw new RoverError(`Couldn't list the account's vehicles (HTTP ${res.status}).`);
  const data = (await res.json()) as { response?: { vin: string; display_name?: string }[] };
  const list = data.response ?? [];
  if (list.length === 0) throw new RoverError("This Tesla account has no vehicles.", 404);
  const pick = list.find((v) => v.vin.startsWith("7G2")) ?? list[0];
  const vehicle = { vin: pick.vin, name: pick.display_name || "Cybertruck" };
  await env.ROVER_KV.put(K.vehicle, JSON.stringify(vehicle));
  return vehicle;
}

async function vehicle(env: Env): Promise<Vehicle> {
  return (await env.ROVER_KV.get<Vehicle>(K.vehicle, "json")) ?? chooseVehicle(env);
}

/** Daily ceiling on paid calls, so a stuck phone can't run up the bill. About $1 a day at most. */
export const DAILY_CALL_CAP = 450;

async function spend(env: Env, now: Date): Promise<boolean> {
  const key = K.usage(nyDay(now));
  const used = Number((await env.ROVER_KV.get(key)) ?? 0);
  if (used >= DAILY_CALL_CAP) return false;
  await env.ROVER_KV.put(key, String(used + 1), { expirationTtl: 60 * 60 * 48 });
  return true;
}

const EMPTY: Omit<TruckReading, "state"> = {
  at: null,
  soc: null,
  rangeMi: null,
  chargeLimit: null,
  charging: null,
  chargerKw: null,
  minutesToLimit: null,
  lat: null,
  lon: null,
  heading: null,
  speedMph: null,
  shift: null,
  odometerMi: null,
  outsideF: null,
  name: null,
};

/** Shapes Tesla's vehicle_data into Rover's reading. */
export function toReading(data: Record<string, any>, name: string | null): TruckReading {
  const charge = data.charge_state ?? {};
  const drive = data.drive_state ?? {};
  const climate = data.climate_state ?? {};
  const vs = data.vehicle_state ?? {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const outsideC = num(climate.outside_temp);
  const minutes = num(charge.minutes_to_full_charge);
  return {
    state: "online",
    at: num(drive.timestamp) ?? num(charge.timestamp) ?? Date.now(),
    soc: num(charge.battery_level),
    rangeMi: num(charge.battery_range),
    chargeLimit: num(charge.charge_limit_soc),
    charging: typeof charge.charging_state === "string" ? charge.charging_state : null,
    chargerKw: num(charge.charger_power),
    minutesToLimit: minutes,
    lat: num(drive.latitude) ?? num(drive.active_route_latitude),
    lon: num(drive.longitude) ?? num(drive.active_route_longitude),
    heading: num(drive.heading),
    speedMph: num(drive.speed),
    shift: typeof drive.shift_state === "string" ? drive.shift_state : null,
    odometerMi: num(vs.odometer),
    outsideF: outsideC == null ? null : Math.round(outsideC * 1.8 + 32),
    name,
    // The truck's own navigation, when a destination is set: where, and the charge it expects there.
    routeDest: typeof drive.active_route_destination === "string" ? drive.active_route_destination : null,
    routeArrivePct: num(drive.active_route_energy_at_arrival),
    routeMinutes: num(drive.active_route_minutes_to_arrival),
    routeMiles: num(drive.active_route_miles_to_arrival),
  };
}

/**
 * Reads the truck. Never wakes it unless asked: a sleeping truck is parked, and waking costs ten reads.
 * Readings are kept for 45 seconds so two phones polling at once pay once.
 */
export async function readTruck(env: Env, opts: { wake?: boolean; now?: Date } = {}): Promise<TruckReading> {
  const now = opts.now ?? new Date();
  const tokens = await env.ROVER_KV.get(K.tokens);
  if (!tokens) return { state: "unlinked", ...EMPTY };
  const cached = await env.ROVER_KV.get<{ reading: TruckReading; savedAt: number }>(K.truckCache, "json");
  if (!opts.wake && cached && now.getTime() - cached.savedAt < 45_000) return cached.reading;

  const v = await vehicle(env);
  if (!(await spend(env, now))) {
    const last = cached?.reading ?? { state: "error" as const, ...EMPTY };
    return { ...last, note: "Hit today's safety cap on truck readings, so this is the last one." };
  }
  if (opts.wake) {
    await fleet(env, `/api/1/vehicles/${v.vin}/wake_up`, { method: "POST" });
  }
  const endpoints = encodeURIComponent("charge_state;drive_state;location_data;climate_state;vehicle_state");
  const res = await fleet(env, `/api/1/vehicles/${v.vin}/vehicle_data?endpoints=${endpoints}`);
  if (res.status === 408) {
    const last = cached?.reading;
    const reading: TruckReading = last ? { ...last, state: "asleep" } : { state: "asleep", ...EMPTY, name: v.name };
    await env.ROVER_KV.put(K.truckCache, JSON.stringify({ reading, savedAt: now.getTime() }));
    return reading;
  }
  if (res.status === 401) throw new RoverError("Tesla sign-in expired. Reconnect the truck from Settings.", 401);
  if (!res.ok) throw new RoverError(`The truck didn't answer (HTTP ${res.status}).`);
  const data = (await res.json()) as { response?: Record<string, unknown> };
  const reading = toReading(data.response ?? {}, v.name);
  await env.ROVER_KV.put(K.truckCache, JSON.stringify({ reading, savedAt: now.getTime() }));
  return reading;
}

/** One Supercharger near the truck, as Tesla reports it. Distances in miles. */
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

/** Shapes Tesla's nearby_charging_sites into Rover's list of Superchargers. */
export function toStalls(data: Record<string, any>): StallSite[] {
  const list: any[] = Array.isArray(data.superchargers) ? data.superchargers : [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const out: StallSite[] = [];
  for (const s of list) {
    const lat = num(s?.location?.lat);
    const lon = num(s?.location?.long ?? s?.location?.lon);
    if (lat == null || lon == null) continue;
    out.push({
      name: String(s?.name ?? "Supercharger").slice(0, 120),
      lat,
      lon,
      distanceMi: num(s?.distance_miles),
      open: num(s?.available_stalls),
      total: num(s?.total_stalls),
      closed: s?.site_closed === true,
    });
  }
  return out.slice(0, 12);
}

/**
 * Open stalls at the Superchargers near the truck. Only asks Tesla when the truck's last reading says
 * it's awake, so it never wakes a parked truck. Kept for three minutes so two phones pay once.
 */
export async function readStalls(env: Env, opts: { now?: Date } = {}): Promise<StallsReading> {
  const now = opts.now ?? new Date();
  if (!(await env.ROVER_KV.get(K.tokens))) return { state: "unlinked", at: null, sites: [] };
  const cached = await env.ROVER_KV.get<{ reading: StallsReading; savedAt: number }>(K.stalls, "json");
  if (cached && now.getTime() - cached.savedAt < 180_000) return cached.reading;
  const truck = await env.ROVER_KV.get<{ reading: TruckReading; savedAt: number }>(K.truckCache, "json");
  if (!truck || truck.reading.state !== "online" || now.getTime() - truck.savedAt > 10 * 60_000) {
    return { state: truck?.reading.state === "online" ? "offline" : "asleep", at: null, sites: cached?.reading.sites ?? [] };
  }
  const v = await vehicle(env);
  if (!(await spend(env, now))) return { state: "capped", at: cached?.reading.at ?? null, sites: cached?.reading.sites ?? [] };
  const res = await fleet(env, `/api/1/vehicles/${v.vin}/nearby_charging_sites`);
  if (res.status === 408) return { state: "asleep", at: null, sites: [] };
  if (res.status === 401) throw new RoverError("Tesla sign-in expired. Reconnect the truck from Settings.", 401);
  if (!res.ok) throw new RoverError(`The truck didn't answer (HTTP ${res.status}).`);
  const data = (await res.json()) as { response?: Record<string, unknown> };
  const reading: StallsReading = { state: "online", at: now.getTime(), sites: toStalls(data.response ?? {}) };
  await env.ROVER_KV.put(K.stalls, JSON.stringify({ reading, savedAt: now.getTime() }));
  return reading;
}

/**
 * Sends a destination to the truck's navigation, the same as sharing it from the Tesla app.
 * Tesla handles this command through its REST API, so it needs no paired key.
 */
export async function sendDestination(env: Env, text: string, now = new Date()): Promise<{ ok: boolean; note: string }> {
  const v = await vehicle(env);
  if (!(await spend(env, now))) return { ok: false, note: "Hit today's safety cap on truck calls." };
  const body = JSON.stringify({
    type: "share_ext_content_raw",
    locale: "en-US",
    timestamp_ms: String(now.getTime()),
    value: { "android.intent.extra.TEXT": text },
  });
  let res = await fleet(env, `/api/1/vehicles/${v.vin}/command/navigation_request`, { method: "POST", body });
  if (res.status === 408) {
    // Asleep: wake it, give it a moment, then try once more.
    await fleet(env, `/api/1/vehicles/${v.vin}/wake_up`, { method: "POST" });
    for (let i = 0; i < 6 && res.status === 408; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      res = await fleet(env, `/api/1/vehicles/${v.vin}/command/navigation_request`, { method: "POST", body });
    }
  }
  if (res.status === 408) return { ok: false, note: "The truck is asleep and didn't wake in time. Try again in a minute." };
  if (!res.ok) return { ok: false, note: `The truck didn't take it (HTTP ${res.status}).` };
  const data = (await res.json().catch(() => ({}))) as { response?: { result?: boolean; reason?: string } };
  if (data.response?.result === false) return { ok: false, note: data.response.reason || "The truck turned it down." };
  return { ok: true, note: "Sent to the truck's navigation." };
}
