import { K, type Env } from "./env";

/**
 * Tesla needs a P-256 public key at /.well-known/appspecific/com.tesla.3p.public-key.pem.
 * The Worker makes its own pair on first use and keeps it in KV, so nobody has to handle a private key.
 * Rover's stop sending goes through Tesla's REST API and doesn't sign with it; the key is there for
 * registration, and for signed commands later if they're ever wanted.
 */
export async function publicKeyPem(env: Env): Promise<string> {
  const stored = await env.ROVER_KV.get<{ publicPem: string; privateJwk: JsonWebKey }>(K.keyPair, "json");
  if (stored?.publicPem) return stored.publicPem;
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const spki = (await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer;
  const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const publicPem = toPem(spki, "PUBLIC KEY");
  await env.ROVER_KV.put(K.keyPair, JSON.stringify({ publicPem, privateJwk }));
  return publicPem;
}

export function toPem(der: ArrayBuffer, label: string): string {
  const bytes = new Uint8Array(der);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}
