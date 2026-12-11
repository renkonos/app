import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke tests point at an already-running dashboard (dev or prod) via
 * PLAYWRIGHT_BASE_URL — no webServer block, since spinning up a throwaway
 * dev server needs the full Postgres/Ollama stack these tests don't care
 * about. Run against prod right after a deploy: `just prod-smoke`.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4860",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
