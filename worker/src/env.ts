export interface Env {
  ROVER_KV: KVNamespace;
  /** Rover's origin, for CORS. */
  ROVER_ORIGIN: string;
  /** Rover's address, for the phone link. */
  ROVER_URL: string;
  /** Optional: set as Worker secrets in Cloudflare. Otherwise the setup page stores them. */
  TESLA_CLIENT_ID?: string;
  TESLA_CLIENT_SECRET?: string;
  /** Tests only: overrides fetch. */
  fetcher?: typeof fetch;
}

export const FLEET_BASE = "https://fleet-api.prd.na.vn.cloud.tesla.com";
export const AUTH_URL = "https://auth.tesla.com/oauth2/v3/authorize";
export const TOKEN_URL = "https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token";
export const SCOPES = "openid offline_access vehicle_device_data vehicle_location vehicle_cmds";

/** KV keys in one place. */
export const K = {
  creds: "tesla:creds",
  tokens: "tesla:tokens",
  vehicle: "tesla:vehicle",
  registered: "tesla:registered",
  keyPair: "key:pair",
  state: (s: string) => `oauth:state:${s}`,
  device: (hash: string) => `device:${hash}`,
  pairing: (hash: string) => `pairing:${hash}`,
  setupOwner: "setup:owner",
  reconnect: (code: string) => `reconnect:${code}`,
  family: "family:token",
  eta: "family:eta",
  truckCache: "truck:cache",
  stalls: "truck:stalls",
  usage: (day: string) => `usage:${day}`,
} as const;

export function doFetch(env: Env): typeof fetch {
  return env.fetcher ?? fetch;
}
