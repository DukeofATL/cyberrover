/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { execSync } from "node:child_process";

const BASE = "./";

// Shown in settings so anyone can tell which build a phone is running.
function buildStamp(): string {
  let sha = "dev";
  try {
    sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    /* not a git checkout */
  }
  const day = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  return `${sha} · ${day}`;
}

export default defineConfig({
  base: BASE,
  define: { __BUILD__: JSON.stringify(buildStamp()) },
  plugins: [
    react(),
    VitePWA({
      // Prompt, so a new build never swaps under Kat mid-drive; the app shows a tap-to-reload banner.
      registerType: "prompt",
      manifest: {
        name: "CyberRover",
        short_name: "Rover",
        description:
          "Offline A/B/C overnight planner for the family Cybertruck run from Deerfield Beach to Bethany.",
        theme_color: "#050607",
        background_color: "#050607",
        display: "standalone",
        orientation: "portrait",
        id: BASE,
        start_url: BASE,
        scope: BASE,
        icons: [
          { src: "icons/icon-48.png", sizes: "48x48", type: "image/png", purpose: "any" },
          { src: "icons/icon-96.png", sizes: "96x96", type: "image/png", purpose: "any" },
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "icons/icon-monochrome-512.png", sizes: "512x512", type: "image/png", purpose: "monochrome" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest,woff2}"],
        navigateFallback: "index.html",
        // Let the service worker files themselves load from the network, never as the app page.
        navigateFallbackDenylist: [/sw\.js$/, /workbox-[^/]*\.js$/],
        // The app is English only; skip the other font subsets.
        globIgnores: ["**/*{cyrillic,greek,vietnamese,latin-ext}*"],
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
