import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/visual",
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  fullyParallel: false,
  retries: 0,
  use: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    channel: "chrome",
    baseURL: "http://127.0.0.1:4174",
    reducedMotion: "reduce",
  },
  webServer: {
    command: "pnpm preview --host 127.0.0.1 --port 4174",
    port: 4174,
    reuseExistingServer: true,
  },
});
