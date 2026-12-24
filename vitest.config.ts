import { defineConfig } from "vitest/config";

// The browser tests in app/e2e belong to Playwright.
export default defineConfig({ test: { include: ["packages/*/test/**/*.test.ts", "app/test/**/*.test.ts"] } });
