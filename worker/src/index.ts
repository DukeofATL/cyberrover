import {
  corsHeaders,
  deviceFor,
  familyToken,
  forgetDevice,
  isFamilyToken,
  isLinked,
  isSetupOwner,
  newPairing,
  redeemPairing,
  claimSetup,
} from "./auth";
import { AUTH_URL, K, SCOPES, type Env } from "./env";
import { publicKeyPem } from "./keys";
import { familyPage, messagePage, phoneLinkPage, setupPage } from "./pages";
import { RoverError, chooseVehicle, exchangeCode, getCreds, readStalls, readTruck, registerPartner, sendDestination, type Vehicle } from "./tesla";
import { html, json, randomToken } from "./util";

/** What Rover posts for the family page. No position, ever. */
export interface FamilyEta {
  etaAt: number;
  destination: string;
  milesLeft: number | null;
  next: string | null;
  status: "ok" | "watch" | "late";
  statusText: string;
  arrived: boolean;
  updatedAt: number;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (err) {
      const status = err instanceof RoverError ? err.status : 500;
      const message = err instanceof Error ? err.message : "Something went wrong.";
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) return withCors(env, request, json({ error: message }, { status }));
      return html(messagePage("Rover", message), { status });
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(env, request) });

  if (path === "/.well-known/appspecific/com.tesla.3p.public-key.pem" && method === "GET") {
    return new Response(await publicKeyPem(env), { headers: { "content-type": "application/x-pem-file" } });
  }

  // This address once served a copy of the Rover app, whose service worker may still sit in a phone's
  // browser and answer every page from its cache. Browsers check this file for updates, so serve one
  // that removes itself and reloads its pages, which lets the backend's own pages through.
  if (path === "/sw.js" && method === "GET") {
    return new Response(RETIRE_SW, {
      headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "clear-site-data": '"cache"' },
    });
  }

  if (path === "/" || path === "/setup") return setup(request, env, url);
  if (path === "/setup/claim" && method === "POST") return claim(request, env, url);
  if (path === "/setup/keys" && method === "POST") return saveKeys(request, env, url);
  if (path === "/setup/register" && method === "POST") return register(request, env, url);
  if (path === "/setup/phone-link" && method === "POST") return setupPhoneLink(request, env, url);
  if (path === "/auth/login" && method === "GET") return login(request, env, url);
  if (path === "/auth/callback" && method === "GET") return callback(request, env, url);

  const family = /^\/family\/([A-Za-z0-9_-]{8,40})(\.json)?$/.exec(path);
  if (family && method === "GET") return familyRoute(env, family[1], !!family[2]);

  if (path.startsWith("/api/")) return withCors(env, request, await api(request, env, url, path, method));

  return html(messagePage("Not found", "There's nothing here."), { status: 404 });
}

/* ---------- Setup ---------- */

async function setupView(env: Env, url: URL, owner: boolean, error?: string) {
  const [creds, registered, linked, vehicle, canClaim] = await Promise.all([
    getCreds(env),
    env.ROVER_KV.get(K.registered),
    isLinked(env),
    env.ROVER_KV.get<Vehicle>(K.vehicle, "json"),
    owner ? Promise.resolve(false) : claimable(env),
  ]);
  return setupPage({
    origin: url.origin,
    owner,
    claimable: canClaim,
    hasCreds: !!creds,
    credsFromEnv: !!(env.TESLA_CLIENT_ID && env.TESLA_CLIENT_SECRET),
    registered: !!registered,
    linked,
    truckName: vehicle?.name ?? null,
    error,
  });
}

async function setup(request: Request, env: Env, url: URL): Promise<Response> {
  return html(await setupView(env, url, await isSetupOwner(env, request)));
}

/** True when a new browser may still take setup: nobody owns it yet, or no Tesla app has been saved. */
async function claimable(env: Env): Promise<boolean> {
  const [owner, creds] = await Promise.all([env.ROVER_KV.get(K.setupOwner), env.ROVER_KV.get(K.creds)]);
  return !owner || !creds;
}

async function claim(request: Request, env: Env, url: URL): Promise<Response> {
  if (await isSetupOwner(env, request)) return back(url);
  if (!(await claimable(env))) return html(messagePage("Rover setup", "Setup already belongs to another browser."), { status: 403 });
  const setCookie = await claimSetup(env, true);
  return new Response(null, { status: 303, headers: { location: `${url.origin}/setup`, "set-cookie": setCookie! } });
}

function back(url: URL): Response {
  return Response.redirect(`${url.origin}/setup`, 303);
}

async function saveKeys(request: Request, env: Env, url: URL): Promise<Response> {
  if (!(await isSetupOwner(env, request))) return html(messagePage("Rover setup", "Open setup in the browser that started it."), { status: 403 });
  if (await isLinked(env)) return html(messagePage("Rover setup", "The truck is already linked, so the Tesla app can't be changed here."), { status: 409 });
  const form = await request.formData();
  const clientId = String(form.get("client_id") ?? "").trim();
  const clientSecret = String(form.get("client_secret") ?? "").trim();
  if (!clientId || !clientSecret || clientId.length > 200 || clientSecret.length > 400) {
    return html(await setupView(env, url, true, "Paste both the client ID and the secret."), { status: 400 });
  }
  await env.ROVER_KV.put(K.creds, JSON.stringify({ clientId, clientSecret }));
  return back(url);
}

async function register(request: Request, env: Env, url: URL): Promise<Response> {
  if (!(await isSetupOwner(env, request))) return html(messagePage("Rover setup", "Open setup in the browser that started it."), { status: 403 });
  await publicKeyPem(env); // make sure the key exists before Tesla looks for it
  try {
    await registerPartner(env, url.hostname);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Registration failed.";
    return html(await setupView(env, url, true, msg), { status: 502 });
  }
  return back(url);
}

async function setupPhoneLink(request: Request, env: Env, url: URL): Promise<Response> {
  if (!(await isSetupOwner(env, request))) return html(messagePage("Rover setup", "Open setup in the browser that started it."), { status: 403 });
  if (!(await isLinked(env))) return back(url);
  const vehicle = await env.ROVER_KV.get<Vehicle>(K.vehicle, "json");
  return html(phoneLinkPage(vehicle?.name ?? "the truck", phoneLink(env, url, await newPairing(env))));
}

function phoneLink(env: Env, url: URL, code: string): string {
  return `${env.ROVER_URL}#truck=${encodeURIComponent(`${url.origin}|${code}`)}`;
}

/* ---------- Tesla sign-in ---------- */

async function login(request: Request, env: Env, url: URL): Promise<Response> {
  const owner = await isSetupOwner(env, request);
  const r = url.searchParams.get("r");
  const reconnect = !!r && r.length < 100 && (await env.ROVER_KV.get(K.reconnect(r))) !== null;
  if (reconnect) await env.ROVER_KV.delete(K.reconnect(r!));
  if (!owner && !reconnect) return html(messagePage("Rover setup", "Open setup in the browser that started it."), { status: 403 });
  const creds = await getCreds(env);
  if (!creds) return back(url);
  const state = randomToken(18);
  await env.ROVER_KV.put(K.state(state), "1", { expirationTtl: 600 });
  const auth = new URL(AUTH_URL);
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("client_id", creds.clientId);
  auth.searchParams.set("redirect_uri", `${url.origin}/auth/callback`);
  auth.searchParams.set("scope", SCOPES);
  auth.searchParams.set("state", state);
  auth.searchParams.set("prompt_missing_scopes", "true");
  return Response.redirect(auth.toString(), 302);
}

async function callback(request: Request, env: Env, url: URL): Promise<Response> {
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const denied = url.searchParams.get("error");
  if (denied) return html(messagePage("Not connected", "Tesla sign-in was cancelled or refused, so nothing changed."), { status: 400 });
  if (!state || !code || (await env.ROVER_KV.get(K.state(state))) === null) {
    return html(messagePage("Link expired", "That sign-in link is old. Start again from setup."), { status: 400 });
  }
  await env.ROVER_KV.delete(K.state(state));
  await exchangeCode(env, code, `${url.origin}/auth/callback`);
  await env.ROVER_KV.delete(K.truckCache);
  const vehicle = await chooseVehicle(env);
  return html(phoneLinkPage(vehicle.name, phoneLink(env, url, await newPairing(env))));
}

/* ---------- Family ---------- */

async function familyRoute(env: Env, token: string, wantsJson: boolean): Promise<Response> {
  if (!(await isFamilyToken(env, token))) return html(messagePage("Link turned off", "This trip link isn't active. Ask for a new one."), { status: 404 });
  if (!wantsJson) return html(familyPage());
  const eta = await env.ROVER_KV.get<FamilyEta>(K.eta, "json");
  return json({ eta });
}

/* ---------- Rover's API ---------- */

function withCors(env: Env, request: Request, res: Response): Response {
  const headers = new Headers(res.headers);
  corsHeaders(env, request).forEach((v, k) => headers.set(k, v));
  return new Response(res.body, { status: res.status, headers });
}

async function api(request: Request, env: Env, url: URL, path: string, method: string): Promise<Response> {
  if (path === "/api/pair" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { code?: string; name?: string };
    const token = await redeemPairing(env, String(body.code ?? ""), String(body.name ?? "Phone"));
    if (!token) return json({ error: "That phone link has been used or has expired. Make a new one in setup." }, { status: 400 });
    const vehicle = await env.ROVER_KV.get<Vehicle>(K.vehicle, "json");
    return json({ token, truck: vehicle?.name ?? null });
  }

  const device = await deviceFor(env, request);
  if (!device) return json({ error: "This phone isn't linked to the truck." }, { status: 401 });

  if (path === "/api/truck" && method === "GET") {
    const reading = await readTruck(env, { wake: url.searchParams.get("wake") === "1" });
    return json(reading);
  }

  if (path === "/api/stalls" && method === "GET") {
    return json(await readStalls(env));
  }

  if (path === "/api/nav" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { text?: string };
    const text = String(body.text ?? "").trim();
    if (!text || text.length > 500) return json({ ok: false, note: "Nothing to send." }, { status: 400 });
    if (!(await isLinked(env))) return json({ ok: false, note: "The truck isn't linked." }, { status: 409 });
    const result = await sendDestination(env, text);
    return json(result, { status: result.ok ? 200 : 502 });
  }

  if (path === "/api/eta" && method === "POST") {
    const eta = cleanEta(await request.json().catch(() => null));
    if (!eta) return json({ error: "That ETA didn't make sense." }, { status: 400 });
    await env.ROVER_KV.put(K.eta, JSON.stringify(eta), { expirationTtl: 60 * 60 * 24 * 21 });
    return json({ ok: true });
  }

  if (path === "/api/family-link" && (method === "GET" || method === "POST")) {
    const reset = method === "POST" && url.searchParams.get("reset") === "1";
    const token = await familyToken(env, reset);
    return json({ url: `${url.origin}/family/${token}` });
  }

  if (path === "/api/phone-link" && method === "POST") {
    return json({ url: phoneLink(env, url, await newPairing(env)) });
  }

  if (path === "/api/reconnect" && method === "POST") {
    const code = randomToken(18);
    await env.ROVER_KV.put(K.reconnect(code), "1", { expirationTtl: 600 });
    return json({ url: `${url.origin}/auth/login?r=${code}` });
  }

  if (path === "/api/device" && method === "DELETE") {
    await forgetDevice(env, request);
    return json({ ok: true });
  }

  return json({ error: "Not found." }, { status: 404 });
}

/** Keeps only the fields the family page shows, so nothing else (like a position) can be stored there. */
export function cleanEta(raw: unknown, now = Date.now()): FamilyEta | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const etaAt = Number(r.etaAt);
  if (!Number.isFinite(etaAt)) return null;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const status = r.status === "watch" || r.status === "late" ? r.status : "ok";
  const miles = Number(r.milesLeft);
  return {
    etaAt,
    destination: str(r.destination, 80),
    milesLeft: Number.isFinite(miles) && r.milesLeft !== null ? Math.max(0, Math.round(miles)) : null,
    next: str(r.next, 80) || null,
    status,
    statusText: str(r.statusText, 80),
    arrived: r.arrived === true,
    updatedAt: now,
  };
}

/** A service worker that unregisters itself and reloads the pages it controlled. */
export const RETIRE_SW = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const pages = await self.clients.matchAll({ type: "window" });
    for (const page of pages) page.navigate(page.url);
  })());
});
`;
