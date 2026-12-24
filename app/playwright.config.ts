import { defineConfig } from "@playwright/test";

const executablePath = process.env.CHROMIUM_PATH || undefined;

/** Runs against the production build, CSP included. `chain.spec.ts` uses testnet. */
export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 60_000 },
  fullyParallel: true,
  workers: 3,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    viewport: { width: 1280, height: 860 },
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
    launchOptions: { executablePath },
  },
  projects: [
    // Drawing the scene in software takes most of the time, so only one project does.
    { name: "scene", testMatch: "scene.spec.ts", use: { viewport: { width: 640, height: 480 }, launchOptions: { executablePath, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } } },
    { name: "app", testIgnore: "scene.spec.ts", use: { launchOptions: { executablePath, args: ["--disable-3d-apis"] } } },
  ],
  webServer: { command: "npm run build && npm run preview -- --strictPort", port: 4173, reuseExistingServer: !process.env.CI },
});
