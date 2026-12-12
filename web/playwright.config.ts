import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke tests against the deployed demo stage (e2e/). They sign in with the "Try as" buttons, so they
 * need no inbox, and they touch nothing outside the demo. `make smoke` finds the demo's URL.
 */
const baseURL = process.env.DEMO_URL;
if (!baseURL) throw new Error("Set DEMO_URL to the demo site's address, or run `make smoke`, which looks it up.");

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // A live site over the network: one retry in CI rides out a blip without hiding a real break.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  // Travel Tabby is built for phones, so the smoke tests use one.
  projects: [{ name: "phone", use: { ...devices["Pixel 7"] } }],
});
