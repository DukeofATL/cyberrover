import { useState, type ReactNode } from "react";
import { familyLink, phoneLink, reconnectLink, unlink } from "../truck/client";
import { agoWords, truckLine } from "../truck/charge";
import { useTruck } from "../truck/useTruck";
import { shareText } from "./links";
import { Battery, Icon } from "./parts";

/** Shown once, when a phone link has just been opened on this phone. */
export function PairBanner() {
  const truck = useTruck();
  if (!truck?.pending) return null;
  const host = new URL(truck.pending.base).host;
  return (
    <section className="panel" aria-label="Link the truck">
      <div className="t" style={{ fontWeight: 600, fontSize: "var(--fs-l)" }}>Link this phone to the truck?</div>
      <p className="sub">
        Rover will read the truck's charge and position through <span className="mono">{host}</span> and can send stops to its
        navigation.
      </p>
      <div className="btn-row">
        <button className="btn solid" disabled={truck.busy} onClick={() => void truck.confirmPair()}>
          Link
        </button>
        <button className="btn ghost" onClick={truck.dismissPair}>
          Not now
        </button>
      </div>
    </section>
  );
}

/** One line for the Truck group's summary row. */
export function truckSummary(truck: ReturnType<typeof useTruck>): string {
  if (!truck?.link) return "Not linked";
  const soc = truck.reading?.soc;
  return soc != null ? `Linked · ${Math.round(soc)}% now` : "Linked";
}

/** The truck section in Settings: the reading, then whatever the sheet puts in the middle, then the link actions. */
export function TruckSettings({ children }: { children?: ReactNode }) {
  const truck = useTruck();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!truck) return <>{children}</>;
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
      <>
        <p className="note">Not linked. Open the phone link from Rover's truck setup on this phone to read live charge and send stops.</p>
        {truck.error && <p className="note alert-text">{truck.error}</p>}
        {children}
      </>
    );
  }

  return (
    <>
      <div className="truck-row">
        {reading?.soc != null && <Battery frac={reading.soc / 100} width={26} height={13} />}
        {reading?.soc != null && <b className="charge-text" style={{ fontSize: "var(--fs-l)" }}>{Math.round(reading.soc)}%</b>}
        <span className="grow sub">
          {link.truck ?? reading?.name ?? "Truck"}
          {reading && reading.state !== "unlinked" ? ` · ${truckLine(reading).replace(/^\d+%\s*·?\s*/, "")}${reading.at ? ` · read ${agoWords(reading.at)}` : ""}` : " · no reading yet"}
        </span>
      </div>
      {reading?.state === "unlinked" && <p className="note alert-text">The backend has lost its Tesla sign-in. Use Reconnect Tesla below.</p>}
      {truck.error && <p className="note alert-text">{truck.error}</p>}
      {children}
      <div className="btn-row">
        <button className="btn" disabled={busy} onClick={() => void run(async () => void (await shareText("Follow the drive", `Live ETA for the drive: ${await familyLink(link)}`)))}>
          <Icon name="share" size={18} /> Family link
        </button>
        <button className="btn" disabled={busy} onClick={() => void run(async () => void (await shareText("Rover phone link", await phoneLink(link))))}>
          <Icon name="plus" size={18} /> Add a phone
        </button>
      </div>
      <p className="note">The family link shows the ETA and the next stop, never where you are.</p>
      {note && <p className="note">{note}</p>}
      <details>
        <summary className="link-row">
          Reconnect Tesla, new family link, unlink <Icon name="chev" size={16} />
        </summary>
        <div className="btn-row" style={{ flexWrap: "wrap" }}>
          <button className="btn ghost" disabled={busy} onClick={() => void run(async () => void window.open(await reconnectLink(link), "_blank", "noopener"))}>
            Reconnect Tesla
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
            New family link
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => void run(() => unlink(link))}>
            Unlink
          </button>
        </div>
      </details>
    </>
  );
}
