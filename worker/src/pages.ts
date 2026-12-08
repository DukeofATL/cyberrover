import { escapeHtml as e } from "./util";

const STYLE = `
:root{color-scheme:dark;--bg:#050607;--panel:#0f1316;--line:#1f262b;--t1:#eaf6f4;--t2:#9db5a8;--t3:#859890;--ring:#34e0d4;--go:#c4ec7a;--watch:#ffaa5c;--nogo:#ff5a5f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t1);font:16px/1.5 Inter,system-ui,sans-serif;padding:24px 16px 48px}
main{max-width:560px;margin:0 auto}h1{font-size:22px;margin:0 0 4px;letter-spacing:.02em}h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--t2);margin:0 0 8px}
.sub{color:var(--t2);margin:0 0 20px}.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;margin:0 0 12px}
.done h2::before{content:"✓ ";color:var(--go)}.muted{color:var(--t3);font-size:14px}code,.mono{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:13px;word-break:break-all}
.copy{display:flex;gap:8px;align-items:center;background:#0a0d0f;border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:6px 0}.copy code{flex:1}
label{display:block;font-size:13px;color:var(--t2);margin:10px 0 4px}input{width:100%;background:#0a0d0f;border:1px solid var(--line);border-radius:8px;color:var(--t1);padding:10px;font:inherit}
button,.btn{display:inline-block;background:var(--t1);color:var(--bg);border:0;border-radius:8px;padding:10px 14px;font:600 14px Inter,system-ui,sans-serif;letter-spacing:.04em;text-decoration:none;cursor:pointer;margin-top:12px}
button.ghost{background:transparent;color:var(--t1);border:1px solid var(--line);margin:0;padding:6px 10px;font-size:12px}
.err{color:var(--nogo)}.big{font:700 44px/1.1 Inter,system-ui,sans-serif;margin:6px 0}.ok{color:var(--go)}.watch{color:var(--watch)}.late{color:var(--nogo)}
`;

function page(title: string, body: string, script = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(title)}</title><style>${STYLE}</style></head><body><main>${body}</main>${script ? `<script>${script}</script>` : ""}</body></html>`;
}

const COPY_SCRIPT = `document.querySelectorAll("[data-copy]").forEach(b=>b.addEventListener("click",async()=>{const t=b.getAttribute("data-copy");try{await navigator.clipboard.writeText(t);b.textContent="COPIED"}catch{b.textContent="SELECT IT"}setTimeout(()=>b.textContent="COPY",1500)}));
document.querySelectorAll("[data-share]").forEach(b=>b.addEventListener("click",async()=>{const t=b.getAttribute("data-share");if(navigator.share){try{await navigator.share({title:"Rover",text:"Open this on the phone Rover runs on",url:t})}catch{}}else{await navigator.clipboard.writeText(t);b.textContent="COPIED"}}));`;

function copyRow(value: string): string {
  return `<div class="copy"><code>${e(value)}</code><button class="ghost" data-copy="${e(value)}">COPY</button></div>`;
}

export interface SetupView {
  origin: string;
  owner: boolean;
  /** Not the owner yet, but a press here can still take setup. */
  claimable?: boolean;
  hasCreds: boolean;
  credsFromEnv: boolean;
  registered: boolean;
  linked: boolean;
  truckName: string | null;
  error?: string;
}

/** The one page Nate uses to connect the truck. */
export function setupPage(v: SetupView): string {
  if (!v.owner && v.claimable) {
    return page(
      "Rover setup",
      `<h1>Rover setup</h1><p class="sub">Start setup on the phone you'll use to connect the truck. Once you save the Tesla app's ID and secret, setup stays with that phone.</p><form method="post" action="/setup/claim"><button type="submit">START SETUP ON THIS PHONE</button></form>`,
    );
  }
  if (!v.owner) {
    return page(
      "Rover setup",
      `<h1>Rover setup</h1><p class="sub">This setup page belongs to the browser that opened it first. Open it there to carry on.</p>`,
    );
  }
  const redirect = `${v.origin}/auth/callback`;
  const step = (n: number, done: boolean, title: string, inner: string) =>
    `<section class="card${done ? " done" : ""}"><h2>${n}. ${e(title)}</h2>${inner}</section>`;

  const one = step(
    1,
    v.hasCreds,
    "Make the Tesla app",
    `<p>At developer.tesla.com, create an app and give it these two values.</p>
     <label>Allowed origin</label>${copyRow(v.origin)}
     <label>Allowed redirect URI</label>${copyRow(redirect)}
     <p class="muted">Pick the scopes for vehicle information, vehicle location and vehicle commands. Tesla also asks for a payment method; Rover's trip use should stay inside Tesla's $10 monthly credit.</p>`,
  );

  const two = step(
    2,
    v.hasCreds,
    "Paste its client ID and secret",
    v.credsFromEnv
      ? `<p class="muted">Read from the Worker's secrets.</p>`
      : `${v.hasCreds ? `<p class="muted">Saved. If Tesla refuses them, paste both again here.</p>` : ""}<form method="post" action="/setup/keys"><label for="id">Client ID</label><input id="id" name="client_id" autocomplete="off" required>
         <label for="secret">Client secret</label><input id="secret" name="client_secret" type="password" autocomplete="off" required>
         <button type="submit">SAVE</button></form>
         <p class="muted">They stay in this Worker's storage and are never shown again.</p>`,
  );

  const three = step(
    3,
    v.registered,
    "Register with Tesla",
    v.registered
      ? `<p class="muted">Registered.</p>`
      : `<p>Tells Tesla this address owns the app. It checks the public key here first.</p>
         <form method="post" action="/setup/register"><button type="submit"${v.hasCreds ? "" : " disabled"}>REGISTER</button></form>`,
  );

  const four = step(
    4,
    v.linked,
    "Connect the truck",
    v.linked
      ? `<p>Linked to <strong>${e(v.truckName ?? "the truck")}</strong>.</p>
         <form method="post" action="/setup/phone-link"><button type="submit">MAKE A PHONE LINK</button></form>
         <p class="muted">Open the phone link on the phone Rover runs on. It works once, for a day.</p>`
      : `<p>Sign in with the Tesla account the Cybertruck is on and allow access.</p>
         <a class="btn" href="/auth/login"${v.registered ? "" : ' aria-disabled="true"'}>CONNECT TESLA</a>`,
  );

  return page(
    "Rover setup",
    `<h1>Rover setup</h1><p class="sub">Four steps, once. After that this page locks.</p>${v.error ? `<p class="err">${e(v.error)}</p>` : ""}${one}${two}${three}${four}`,
    COPY_SCRIPT,
  );
}

/** Shown after Tesla sign-in, and when a new phone link is made. */
export function phoneLinkPage(truckName: string, link: string): string {
  return page(
    "Rover is linked",
    `<h1>Linked to ${e(truckName)}</h1><p class="sub">Now open this link on the phone Rover runs on. It works once, within a day.</p>
     <section class="card"><h2>Phone link</h2>${copyRow(link)}<button data-share="${e(link)}">SEND TO THE PHONE</button>
     <p class="muted">On that phone it opens Rover and links it. To link a second phone later, use Settings in Rover.</p></section>`,
    COPY_SCRIPT,
  );
}

export function messagePage(title: string, text: string): string {
  return page(title, `<h1>${e(title)}</h1><p class="sub">${e(text)}</p>`);
}

/** The family's page: where the trip stands and when it gets in, with no map and no position. */
export function familyPage(): string {
  const script = `
const url = location.pathname.replace(/\\/$/, "") + ".json";
const $ = (id) => document.getElementById(id);
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (ms) => new Date(ms).toLocaleDateString([], { weekday: "long" });
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? "just now" : m === 1 ? "a minute ago" : m < 60 ? m + " minutes ago" : Math.round(m / 60) + (Math.round(m/60) === 1 ? " hour ago" : " hours ago"); };
async function load() {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error();
    const d = await r.json();
    if (!d.eta) { $("eta").textContent = "Not on the road yet"; $("detail").textContent = "This page fills in once they set off."; return; }
    const t = d.eta;
    $("where").textContent = t.destination || "Arrival";
    $("eta").textContent = t.arrived ? "Arrived" : clock(t.etaAt);
    $("eta").className = "big " + (t.status === "late" ? "late" : t.status === "watch" ? "watch" : "ok");
    $("detail").textContent = t.arrived ? "" : [day(t.etaAt) !== day(Date.now()) ? day(t.etaAt) : null, t.milesLeft != null ? t.milesLeft + " miles to go" : null, t.statusText].filter(Boolean).join(" · ");
    $("next").textContent = t.next ? "Next stop: " + t.next : "";
    $("updated").textContent = "Updated " + ago(t.updatedAt) + (Date.now() - t.updatedAt > 45 * 60000 ? ". The phone may be out of signal." : ".");
  } catch { $("updated").textContent = "Couldn't refresh just now."; }
}
load(); setInterval(load, 60000);`;
  return page(
    "On the road",
    `<h1>On the road</h1><p class="sub" id="where">Arrival</p>
     <section class="card"><h2>Expected</h2><div class="big ok" id="eta">…</div><p id="detail"></p><p id="next" class="muted"></p></section>
     <p class="muted" id="updated"></p>`,
    script,
  );
}
