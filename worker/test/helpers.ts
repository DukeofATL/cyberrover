import type { Env } from "../src/env";

/** An in-memory stand-in for Workers KV with just the calls the Worker makes. */
export function memoryKv() {
  const store = new Map<string, string>();
  const kv = {
    store,
    async get(key: string, type?: "json" | "text") {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
  return kv;
}

export interface Call {
  url: string;
  method: string;
  body: string;
  auth: string | null;
}

/** A stand-in Tesla: answers token, vehicle list, data and command calls the way Fleet API does. */
export function fakeTesla(opts: { asleepReads?: number; asleepCommands?: number; vehicles?: { vin: string; display_name: string }[] } = {}) {
  const calls: Call[] = [];
  let asleepReads = opts.asleepReads ?? 0;
  let asleepCommands = opts.asleepCommands ?? 0;
  let refreshCount = 0;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, method: init?.method ?? "GET", body, auth: headers.get("authorization") });
    const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

    if (url.endsWith("/oauth2/v3/token")) {
      const form = new URLSearchParams(body);
      const grant = form.get("grant_type");
      if (grant === "client_credentials") return ok({ access_token: "partner-token", expires_in: 28800 });
      if (grant === "authorization_code") {
        if (form.get("code") !== "good-code") return ok({ error: "invalid_grant" }, 400);
        return ok({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 28800 });
      }
      if (grant === "refresh_token") {
        refreshCount++;
        return ok({ access_token: `access-r${refreshCount}`, refresh_token: `refresh-r${refreshCount}`, expires_in: 28800 });
      }
    }
    if (url.endsWith("/api/1/partner_accounts")) return ok({ response: { domain: JSON.parse(body).domain } });
    if (url.endsWith("/api/1/vehicles")) {
      return ok({ response: opts.vehicles ?? [{ vin: "5YJ3E1EA0KF000001", display_name: "Model 3" }, { vin: "7G2CEHED0RA000001", display_name: "Nash" }] });
    }
    if (url.includes("/vehicle_data")) {
      if (asleepReads > 0) {
        asleepReads--;
        return ok({ error: "vehicle unavailable" }, 408);
      }
      return ok({
        response: {
          charge_state: { battery_level: 64, battery_range: 201.4, charge_limit_soc: 80, charging_state: "Disconnected", charger_power: 0, minutes_to_full_charge: 0, timestamp: 1_765_000_000_000 },
          drive_state: { latitude: 33.75, longitude: -84.39, heading: 15, speed: 68, shift_state: "D", timestamp: 1_765_000_000_500 },
          climate_state: { outside_temp: 10 },
          vehicle_state: { odometer: 4120.6 },
        },
      });
    }
    if (url.endsWith("/nearby_charging_sites")) {
      return ok({
        response: {
          superchargers: [
            { location: { lat: 30.4, long: -81.62 }, name: "Jacksonville, FL - Busch Drive", distance_miles: 6.2, available_stalls: 8, total_stalls: 12, site_closed: false },
            { location: { lat: 30.33, long: -81.66 }, name: "Jacksonville, FL - Downtown", distance_miles: 11.4, available_stalls: 0, total_stalls: 8, site_closed: false },
            { name: "No location" },
          ],
          destination_charging: [],
        },
      });
    }
    if (url.endsWith("/wake_up")) return ok({ response: { state: "online" } });
    if (url.endsWith("/command/navigation_request")) {
      if (asleepCommands > 0) {
        asleepCommands--;
        return ok({ error: "vehicle unavailable" }, 408);
      }
      return ok({ response: { result: true, reason: "" } });
    }
    return ok({ error: "unexpected" }, 404);
  }) as typeof fetch;
  return { fetcher, calls };
}

export function makeEnv(fetcher: typeof fetch, extra: Partial<Env> = {}) {
  const kv = memoryKv();
  const env = {
    ROVER_KV: kv as unknown as KVNamespace,
    ROVER_ORIGIN: "https://dukeofatl.github.io",
    ROVER_URL: "https://dukeofatl.github.io/cyberrover/",
    fetcher,
    ...extra,
  } satisfies Env;
  return { env, kv };
}

export const BASE = "https://rover-backend.example.workers.dev";
