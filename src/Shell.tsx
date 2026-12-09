import { Component, type ReactNode } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Patch, Wordmark } from "./ui/parts";

const PLAN_KEY = "cyberrover-trip-v2";

/** Catches a render crash so the car never sees a blank screen. Reset clears plan settings only, never the mission log. */
export class CrashGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    const reset = () => {
      try {
        localStorage.removeItem(PLAN_KEY);
      } catch {
        /* storage blocked: a reload is still worth trying */
      }
      location.reload();
    };
    return (
      <div className="app crash" role="alert">
        <h1 className="brand">
          <Patch master="large" />
          <Wordmark />
          <span className="sr-only">Rover</span>
        </h1>
        <h2>Something broke on this screen.</h2>
        <p className="muted">
          Reload first. If it breaks again, reset the plan settings: days, hotels and departure times go back to the defaults, and the mission
          log stays.
        </p>
        <div className="btn-row">
          <button className="btn solid" onClick={() => location.reload()}>
            RELOAD
          </button>
          <button className="btn ghost" onClick={reset}>
            RESET PLAN SETTINGS
          </button>
        </div>
        <p className="muted small">{this.state.error.message}</p>
      </div>
    );
  }
}

/** A new build waits for a tap, so the screen never changes under Kat mid-drive. */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      let last = Date.now();
      const check = () => {
        last = Date.now();
        void registration.update().catch(() => undefined);
      };
      // Check every hour while open, and whenever Rover comes back to the front after ten minutes away,
      // since Kat mostly switches to it rather than opening it fresh.
      setInterval(check, 60 * 60 * 1000);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && Date.now() - last > 10 * 60 * 1000) check();
      });
    },
  });
  if (!needRefresh) return null;
  return (
    <div className="update-banner" role="status">
      <span>Update ready.</span>
      <span className="spacer" />
      <button className="btn ghost" onClick={() => setNeedRefresh(false)}>
        LATER
      </button>
      <button
        className="btn solid"
        onClick={() => {
          void updateServiceWorker(true);
          // If the new version takes over without the page noticing, reload anyway.
          window.setTimeout(() => location.reload(), 4000);
        }}
      >
        RELOAD
      </button>
    </div>
  );
}
