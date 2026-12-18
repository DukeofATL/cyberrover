// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import App from "../src/App";

describe("App renders", () => {
  it("settles without a render loop", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const el = document.createElement("div");
    document.body.appendChild(el);
    let renders = 0;
    const origError = console.error;
    const errors: string[] = [];
    console.error = (...a: unknown[]) => {
      errors.push(String(a[0]));
    };
    await act(async () => {
      createRoot(el).render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
    renders = el.querySelectorAll("*").length;
    console.error = origError;
    expect(renders).toBeGreaterThan(10);
    expect(errors.filter((e) => /Maximum update depth|infinite/i.test(e))).toEqual([]);
    expect(el.textContent).toContain("Battery along the route");
  });
});

describe("App with a linked truck", () => {
  it("shows the truck row and settles", async () => {
    localStorage.setItem("cyberrover-truck", JSON.stringify({ base: "https://rover-backend.test.workers.dev", token: "t".repeat(40), truck: "Nash" }));
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("rover-backend.test.workers.dev/api/truck")) {
        return new Response(
          JSON.stringify({ state: "online", at: Date.now(), soc: 64, rangeMi: 201, chargeLimit: 80, charging: "Disconnected", chargerKw: 0, minutesToLimit: 0, lat: 26.3, lon: -80.1, heading: 0, speedMph: 0, shift: "P", odometerMi: 1, outsideF: 70, name: "Nash" }),
          { status: 200 },
        );
      }
      if (url.includes("/api/family-link")) return new Response(JSON.stringify({ url: "https://rover-backend.test.workers.dev/family/abcdefgh1234" }));
      return new Response("{}", { status: 503 });
    }) as typeof fetch;
    const el = document.createElement("div");
    document.body.appendChild(el);
    await act(async () => {
      createRoot(el).render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    globalThis.fetch = realFetch;
    expect(el.textContent).toContain("TRUCK 64% · 201 mi rated");
    expect(el.textContent).toContain("Parked");
    expect(calls.filter((u) => u.includes("/api/truck")).length).toBeLessThanOrEqual(2);
    localStorage.removeItem("cyberrover-truck");
  });
});
