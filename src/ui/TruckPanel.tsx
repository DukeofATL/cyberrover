import { useState } from "react";
import { familyLink, phoneLink, reconnectLink, unlink } from "../truck/client";
import { agoWords, truckLine } from "../truck/charge";
import { useTruck } from "../truck/useTruck";
import { shareText } from "./links";

/** Shown once, when a phone link has just been opened on this phone. */
export function PairBanner() {
  const truck = useTruck();
  if (!truck?.pending) return null;
  const host = new URL(truck.pending.base).host;
  return (
    <section className="panel banner tight" aria-label="Link the truck">
      <div className="mid">Link this phone to the truck?</div>
      <p className="sub">
        Rover will read the truck's charge and position through <span className="mono">{host}</span> and can send stops to its
        navigation.
      </p>
      <div className="btn-row">
        <button className="btn solid" disabled={truck.busy} onClick={() => void truck.confirmPair()}>
          LINK
        </button>
        <button className="btn ghost" onClick={truck.dismissPair}>
          NOT NOW
        </button>
      </div>
    </section>
  );
}

/** The truck section in Settings. */
export function TruckSettings() {
  const truck = useTruck();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!truck) return null;
  const { link, reading } = truck;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  if (!link) {
    return (
      <div className="field">
        <span className="label">Truck</span>
        <span className="note">Not linked. Open the phone link from Rover's truck setup on this phone to read live charge and send stops.</span>
        {truck.error && <span className="note warn-text">{truck.error}</span>}
      </div>
    );
  }

  return (
    <div className="field">
      <span className="label">Truck · {link.truck ?? reading?.name ?? "linked"}</span>
      <span className="note">
        {reading && reading.state !== "unlinked" ? `${truckLine(reading)}${reading.at ? ` · ${agoWords(reading.at)}` : ""}` : "No reading yet."}
      </span>
      {reading?.state === "unlinked" && <span className="note warn-text">The backend has lost its Tesla sign-in. Use Reconnect Tesla.</span>}
      {truck.error && <span className="note warn-text">{truck.error}</span>}
      <div className="btn-row">
        <button className="btn" disabled={busy} onClick={() => void run(async () => void (await shareText("Follow the drive", `Live ETA for the drive: ${await familyLink(link)}`)))}>
          FAMILY LINK
        </button>
        <button className="btn" disabled={busy} onClick={() => void run(async () => void (await shareText("Rover phone link", await phoneLink(link))))}>
          ADD A PHONE
        </button>
      </div>
      <div className="btn-row">
        <button className="btn ghost" disabled={busy} onClick={() => void run(async () => void window.open(await reconnectLink(link), "_blank", "noopener"))}>
          RECONNECT TESLA
        </button>
        <button
          className="btn ghost"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await familyLink(link, true);
              setNote("The old family link is off. Share the new one with Family link.");
            })
          }
        >
          NEW FAMILY LINK
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => void run(() => unlink(link))}>
          UNLINK
        </button>
      </div>
      {note && <span className="note">{note}</span>}
      <span className="note">The family link shows the ETA and the next stop only, never where you are.</span>
    </div>
  );
}
