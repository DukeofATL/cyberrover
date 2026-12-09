import { K, type Env } from "./env";
import { randomToken, sha256 } from "./util";

/** A phone that may read the truck and send it stops. Only the token's hash is stored. */
export interface Device {
  name: string;
  createdAt: number;
}

const PAIRING_TTL_S = 60 * 60 * 24; // a phone link works for a day, once
const DEVICE_TTL_S = 60 * 60 * 24 * 180; // a linked phone stays linked for six months

export async function isLinked(env: Env): Promise<boolean> {
  return (await env.ROVER_KV.get(K.tokens)) !== null;
}

/** Makes a one-time phone link code. */
export async function newPairing(env: Env): Promise<string> {
  const code = randomToken(18);
  await env.ROVER_KV.put(K.pairing(await sha256(code)), "1", { expirationTtl: PAIRING_TTL_S });
  return code;
}

/** Trades a phone link code for a device token. The code works once. */
export async function redeemPairing(env: Env, code: string, name: string, now = Date.now()): Promise<string | null> {
  if (!code || code.length > 100) return null;
  const key = K.pairing(await sha256(code));
  if ((await env.ROVER_KV.get(key)) === null) return null;
  await env.ROVER_KV.delete(key);
  const token = randomToken(32);
  const device: Device = { name: name.slice(0, 60) || "Phone", createdAt: now };
  await env.ROVER_KV.put(K.device(await sha256(token)), JSON.stringify(device), { expirationTtl: DEVICE_TTL_S });
  return token;
}

/** The device behind a request's bearer token, or null. */
export async function deviceFor(env: Env, request: Request): Promise<Device | null> {
  const token = bearer(request);
  if (!token) return null;
  return env.ROVER_KV.get<Device>(K.device(await sha256(token)), "json");
}

export async function forgetDevice(env: Env, request: Request): Promise<void> {
  const token = bearer(request);
  if (token) await env.ROVER_KV.delete(K.device(await sha256(token)));
}

export async function deviceFromToken(env: Env, token: string | null): Promise<Device | null> {
  if (!token || token.length > 100) return null;
  return env.ROVER_KV.get<Device>(K.device(await sha256(token)), "json");
}

function bearer(request: Request): string | null {
  const h = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S{10,100})$/i.exec(h);
  return m ? m[1] : null;
}

/* ---------- Setup owner ----------
 * Before the truck is linked, the first browser to open /setup becomes its owner by cookie,
 * so someone who stumbles on the address can't put their own Tesla app in first.
 */

const SETUP_COOKIE = "rover_setup";

/**
 * Makes this browser the setup owner. Only a deliberate press (a POST) claims setup, so a link preview or
 * a crawler that opens the page can't. Until the Tesla app's ID and secret are saved, a new press can take
 * setup over, so a lost cookie never locks Nate out; after that, setup stays with its owner.
 */
export async function claimSetup(env: Env, takeover: boolean): Promise<string | null> {
  const stored = await env.ROVER_KV.get(K.setupOwner);
  if (stored && !takeover) return null;
  const token = randomToken(24);
  await env.ROVER_KV.put(K.setupOwner, await sha256(token));
  return `${SETUP_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`;
}

/** True when this request carries the setup owner's cookie. Never claims ownership. */
export async function isSetupOwner(env: Env, request: Request): Promise<boolean> {
  const stored = await env.ROVER_KV.get(K.setupOwner);
  const mine = cookie(request, SETUP_COOKIE);
  return !!stored && !!mine && (await sha256(mine)) === stored;
}

function cookie(request: Request, name: string): string | null {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=") || null;
  }
  return null;
}

/* ---------- Family link ---------- */

export async function familyToken(env: Env, reset = false): Promise<string> {
  const existing = await env.ROVER_KV.get(K.family);
  if (existing && !reset) return existing;
  const token = randomToken(12);
  await env.ROVER_KV.put(K.family, token);
  return token;
}

export async function isFamilyToken(env: Env, token: string): Promise<boolean> {
  const existing = await env.ROVER_KV.get(K.family);
  return !!existing && existing === token;
}

/* ---------- CORS ---------- */

export function corsHeaders(env: Env, request: Request): Headers {
  const h = new Headers();
  const origin = request.headers.get("origin");
  if (origin && origin === env.ROVER_ORIGIN) {
    h.set("access-control-allow-origin", origin);
    h.set("vary", "origin");
    h.set("access-control-allow-headers", "authorization, content-type");
    h.set("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
    h.set("access-control-max-age", "86400");
  }
  return h;
}
