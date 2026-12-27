import { describe, expect, it } from "vitest";
import worker, { cleanEta } from "../src/index";
import { K } from "../src/env";
import { BASE, fakeTesla, makeEnv } from "./helpers";

type Env = ReturnType<typeof makeEnv>["env"];

async function call(env: Env, path: string, init: RequestInit = {}) {
  return worker.fetch(new Request(`${BASE}${path}`, { redirect: "manual", ...init }), env);
}

function cookieFrom(res: Response): string {
  const raw = res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0];
}

/** Runs the whole setup the way Nate would, and returns a linked phone's token. */
async function linkTruck(env: Env) {
  const first = await call(env, "/setup/claim", { method: "POST" });
  const cookie = cookieFrom(first);
  const form = new FormData();
  form.set("client_id", "client-abc");
  form.set("client_secret", "secret-xyz");
  await call(env, "/setup/keys", { method: "POST", body: form, headers: { cookie } });
  await call(env, "/setup/register", { method: "POST", headers: { cookie } });
  const login = await call(env, "/auth/login", { headers: { cookie } });
  const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
  const cb = await call(env, `/auth/callback?code=good-code&state=${state}`, { headers: { cookie } });
  const page = await cb.text();
  const link = /data-share="([^"]+)"/.exec(page)![1].replace(/&amp;/g, "&");
  const [, code] = decodeURIComponent(link.split("#truck=")[1]).split("|");
  const pair = await call(env, "/api/pair", { method: "POST", body: JSON.stringify({ code, name: "Kat's S25" }), headers: { origin: env.ROVER_ORIGIN } });
  const { token } = (await pair.json()) as { token: string };
  return { cookie, token, link, page };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}`, origin: "https://dukeofatl.github.io" });

describe("setup", () => {
  it("serves a P-256 public key and keeps the same one", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const a = await (await call(env, "/.well-known/appspecific/com.tesla.3p.public-key.pem")).text();
    const b = await (await call(env, "/.well-known/appspecific/com.tesla.3p.public-key.pem")).text();
    expect(a).toMatch(/^-----BEGIN PUBLIC KEY-----\n/);
    expect(a).toBe(b);
  });

  it("retires the old Rover service worker left on this address", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const res = await call(env, "/sw.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/javascript/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.text();
    expect(body).toContain("registration.unregister()");
    expect(body).toContain("caches.delete");
  });

  it("claims setup only on a press, and keeps it once the Tesla app is saved", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const preview = await call(env, "/setup");
    expect(preview.headers.get("set-cookie")).toBeNull();
    expect(await preview.text()).toContain("START SETUP ON THIS PHONE");
    const first = await call(env, "/setup/claim", { method: "POST" });
    expect(first.status).toBe(303);
    expect(first.headers.get("set-cookie")).toContain("HttpOnly");
    const cookie = cookieFrom(first);
    expect(await (await call(env, "/setup", { headers: { cookie } })).text()).toContain("Allowed redirect URI");

    // A lost cookie doesn't lock Nate out while nothing is saved: a new press takes setup over.
    const again = await call(env, "/setup/claim", { method: "POST" });
    expect(again.status).toBe(303);
    const cookie2 = cookieFrom(again);
    expect((await call(env, "/setup/keys", { method: "POST", body: new FormData(), headers: { cookie } })).status).toBe(403);

    const form = new FormData();
    form.set("client_id", "mine");
    form.set("client_secret", "mine");
    expect((await call(env, "/setup/keys", { method: "POST", body: form, headers: { cookie: cookie2 } })).status).toBe(303);

    // The owner can paste them again if Tesla refuses them.
    const page2 = await (await call(env, "/setup", { headers: { cookie: cookie2 } })).text();
    expect(page2).toContain("paste both again");
    expect(page2).toContain('action="/setup/keys"');

    // Once the Tesla app is saved, nobody else can take setup.
    const stranger = await call(env, "/setup");
    expect(await stranger.text()).toContain("belongs to the browser that opened it first");
    expect((await call(env, "/setup/claim", { method: "POST" })).status).toBe(403);
    const sneaky = await call(env, "/setup/keys", { method: "POST", body: form });
    expect(sneaky.status).toBe(403);
    const login = await call(env, "/auth/login");
    expect(login.status).toBe(403);
  });

  it("links the truck end to end and picks the Cybertruck", async () => {
    const tesla = fakeTesla();
    const { env, kv } = makeEnv(tesla.fetcher);
    const { page, link, token, cookie } = await linkTruck(env);
    expect(page).toContain("Linked to Nash");
    expect(link.startsWith("https://dukeofatl.github.io/cyberrover/#truck=")).toBe(true);
    expect(token.length).toBeGreaterThan(20);
    expect(JSON.parse(kv.store.get(K.vehicle)!).vin).toMatch(/^7G2/);
    const reg = tesla.calls.find((c) => c.url.endsWith("/partner_accounts"))!;
    expect(JSON.parse(reg.body).domain).toBe("rover-backend.example.workers.dev");
    // The secret and tokens are never echoed back on a page.
    const setup = await (await call(env, "/setup", { headers: { cookie } })).text();
    expect(setup).toContain("Linked to <strong>Nash</strong>");
    expect(setup).not.toContain("secret-xyz");
  });

  it("locks the Tesla app once linked", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const { cookie } = await linkTruck(env);
    const form = new FormData();
    form.set("client_id", "other");
    form.set("client_secret", "other");
    const res = await call(env, "/setup/keys", { method: "POST", body: form, headers: { cookie } });
    expect(res.status).toBe(409);
  });

  it("rejects a callback with an unknown state", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const res = await call(env, "/auth/callback?code=good-code&state=madeup");
    expect(res.status).toBe(400);
  });

  it("uses a phone link once", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const { link } = await linkTruck(env);
    const [, code] = decodeURIComponent(link.split("#truck=")[1]).split("|");
    const again = await call(env, "/api/pair", { method: "POST", body: JSON.stringify({ code }) });
    expect(again.status).toBe(400);
  });
});

describe("Rover's API", () => {
  it("refuses phones that aren't linked, and allows only Rover's origin", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    await linkTruck(env);
    const res = await call(env, "/api/truck", { headers: { authorization: "Bearer not-a-real-token-at-all" } });
    expect(res.status).toBe(401);
    const pre = await call(env, "/api/truck", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    const good = await call(env, "/api/truck", { method: "OPTIONS", headers: { origin: "https://dukeofatl.github.io" } });
    expect(good.headers.get("access-control-allow-origin")).toBe("https://dukeofatl.github.io");
  });

  it("reads the truck in Rover's units and caches it", async () => {
    const tesla = fakeTesla();
    const { env } = makeEnv(tesla.fetcher);
    const { token } = await linkTruck(env);
    const res = await call(env, "/api/truck", { headers: auth(token) });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://dukeofatl.github.io");
    const r = (await res.json()) as Record<string, unknown>;
    expect(r).toMatchObject({ state: "online", soc: 64, rangeMi: 201.4, chargeLimit: 80, lat: 33.75, lon: -84.39, speedMph: 68, outsideF: 50, name: "Nash" });
    await call(env, "/api/truck", { headers: auth(token) });
    expect(tesla.calls.filter((c) => c.url.includes("/vehicle_data")).length).toBe(1);
  });

  it("reports a sleeping truck without waking it", async () => {
    const tesla = fakeTesla({ asleepReads: 1 });
    const { env } = makeEnv(tesla.fetcher);
    const { token } = await linkTruck(env);
    const r = (await (await call(env, "/api/truck", { headers: auth(token) })).json()) as { state: string };
    expect(r.state).toBe("asleep");
    expect(tesla.calls.some((c) => c.url.endsWith("/wake_up"))).toBe(false);
  });

  it("refreshes an expired token and saves the new single-use refresh token", async () => {
    const tesla = fakeTesla();
    const { env, kv } = makeEnv(tesla.fetcher);
    const { token } = await linkTruck(env);
    const t = JSON.parse(kv.store.get(K.tokens)!);
    kv.store.set(K.tokens, JSON.stringify({ ...t, expiresAt: 0 }));
    await call(env, "/api/truck", { headers: auth(token) });
    expect(JSON.parse(kv.store.get(K.tokens)!).refresh).toBe("refresh-r1");
    const read = tesla.calls.find((c) => c.url.includes("/vehicle_data"))!;
    expect(read.auth).toBe("Bearer access-r1");
  });

  it("sends a stop to the truck's navigation", async () => {
    const tesla = fakeTesla();
    const { env } = makeEnv(tesla.fetcher);
    const { token } = await linkTruck(env);
    const res = await call(env, "/api/nav", { method: "POST", body: JSON.stringify({ text: "Buc-ee's, Daytona Beach, FL" }), headers: auth(token) });
    expect(await res.json()).toMatchObject({ ok: true });
    const cmd = tesla.calls.find((c) => c.url.endsWith("/command/navigation_request"))!;
    expect(cmd.url).toContain("/vehicles/7G2CEHED0RA000001/");
    expect(JSON.parse(cmd.body)).toMatchObject({ type: "share_ext_content_raw", value: { "android.intent.extra.TEXT": "Buc-ee's, Daytona Beach, FL" } });
  });

  it("reads open stalls only while the truck is awake, and keeps them three minutes", async () => {
    const tesla = fakeTesla({ asleepReads: 1 });
    const { env } = makeEnv(tesla.fetcher);
    const { token } = await linkTruck(env);
    const stalls = () => tesla.calls.filter((c) => c.url.endsWith("/nearby_charging_sites")).length;
    await call(env, "/api/truck", { headers: auth(token) });
    const asleep = (await (await call(env, "/api/stalls", { headers: auth(token) })).json()) as { state: string };
    expect(asleep.state).toBe("asleep");
    expect(stalls()).toBe(0);
    await env.ROVER_KV.delete("truck:cache");
    await call(env, "/api/truck", { headers: auth(token) });
    const r = (await (await call(env, "/api/stalls", { headers: auth(token) })).json()) as { state: string; sites: { name: string; open: number; total: number; lon: number }[] };
    expect(r.state).toBe("online");
    expect(r.sites).toHaveLength(2);
    expect(r.sites[0]).toMatchObject({ name: "Jacksonville, FL - Busch Drive", open: 8, total: 12, lon: -81.62 });
    await call(env, "/api/stalls", { headers: auth(token) });
    expect(stalls()).toBe(1);
    expect(tesla.calls.some((c) => c.url.endsWith("/wake_up"))).toBe(false);
  });

  it("stops at the daily safety cap", async () => {
    const tesla = fakeTesla();
    const { env, kv } = makeEnv(tesla.fetcher);
    const { token } = await linkTruck(env);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    kv.store.set(K.usage(day), "450");
    const res = await call(env, "/api/nav", { method: "POST", body: JSON.stringify({ text: "Somewhere" }), headers: auth(token) });
    expect(await res.json()).toMatchObject({ ok: false });
    expect(tesla.calls.some((c) => c.url.endsWith("/command/navigation_request"))).toBe(false);
  });

  it("makes a reconnect link that works once", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const { token } = await linkTruck(env);
    const { url } = (await (await call(env, "/api/reconnect", { method: "POST", headers: auth(token) })).json()) as { url: string };
    const path = url.replace(BASE, "");
    expect((await call(env, path)).status).toBe(302);
    expect((await call(env, path)).status).toBe(403);
  });

  it("unlinks a phone", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const { token } = await linkTruck(env);
    await call(env, "/api/device", { method: "DELETE", headers: auth(token) });
    expect((await call(env, "/api/truck", { headers: auth(token) })).status).toBe(401);
  });
});

describe("family page", () => {
  it("shows the ETA Rover posts, and never a position", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const { token } = await linkTruck(env);
    const { url } = (await (await call(env, "/api/family-link", { headers: auth(token) })).json()) as { url: string };
    const path = url.replace(BASE, "");
    expect((await call(env, `${path}.json`)).status).toBe(200);
    expect(await (await call(env, `${path}.json`)).json()).toEqual({ eta: null });
    await call(env, "/api/eta", {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({ etaAt: 1_766_000_000_000, destination: "Bethany, CT", milesLeft: 412.4, next: "Fayetteville hotel", status: "watch", statusText: "Running 20 minutes behind", lat: 33.7, lon: -84.3 }),
    });
    const { eta } = (await (await call(env, `${path}.json`)).json()) as { eta: Record<string, unknown> };
    expect(eta).toMatchObject({ destination: "Bethany, CT", milesLeft: 412, status: "watch" });
    expect(eta).not.toHaveProperty("lat");
    expect(await (await call(env, path)).text()).toContain("On the road");
  });

  it("turns off the old link when reset", async () => {
    const { env } = makeEnv(fakeTesla().fetcher);
    const { token } = await linkTruck(env);
    const a = ((await (await call(env, "/api/family-link", { headers: auth(token) })).json()) as { url: string }).url;
    await call(env, "/api/family-link?reset=1", { method: "POST", headers: auth(token) });
    expect((await call(env, a.replace(BASE, ""))).status).toBe(404);
  });

  it("cleanEta rejects junk", () => {
    expect(cleanEta(null)).toBeNull();
    expect(cleanEta({ etaAt: "soon" })).toBeNull();
    expect(cleanEta({ etaAt: 1, status: "bogus" })?.status).toBe("ok");
  });
});
