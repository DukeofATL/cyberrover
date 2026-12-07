/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const BASE = "./";

export default defineConfig({
  base: BASE,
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
        // The app is English only; skip the other font subsets.
        globIgnores: ["**/*{cyrillic,greek,vietnamese,latin-ext}*"],
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
