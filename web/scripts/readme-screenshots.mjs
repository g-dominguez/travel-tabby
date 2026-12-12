// Takes the README's screenshots (docs/screenshots/) from the deployed demo, on a phone-sized screen.
// Read-only: it signs in with the "Try as" buttons and opens screens, but saves nothing.
// Run it with `make screenshots` (it finds the demo's address), ideally right after `make reset-demo`.
import { chromium, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

const base = process.env.DEMO_URL;
if (!base) throw new Error("Set DEMO_URL to the demo site's address, or run `make screenshots`.");
const out = (name) => fileURLToPath(new URL(`../../docs/screenshots/${name}.png`, import.meta.url));

const browser = await chromium.launch();
// A phone, at 2x so the images stay sharp but small.
const context = await browser.newContext({ ...devices["Pixel 7"], deviceScaleFactor: 2 });

async function shoot(page, name) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: out(name) });
  console.log(`docs/screenshots/${name}.png`);
}

async function tryAs(role) {
  const page = await context.newPage();
  await page.goto(base);
  await page.getByRole("button", { name: `Try as ${role}` }).click();
  await page.getByText(/^Signed in as /).waitFor();
  return page;
}

async function openTab(page, name) {
  await page.getByRole("button", { name, exact: true }).first().click();
}

const conductor = await tryAs("Conductor");
await shoot(conductor, "conductor-dashboard");
await openTab(conductor, "Expenses");
await shoot(conductor, "conductor-expenses");

await context.clearCookies();
await conductor.evaluate(() => localStorage.clear());
const traveler = await tryAs("Traveler");
await shoot(traveler, "traveler-balance");
await openTab(traveler, "Expenses");
await shoot(traveler, "traveler-expenses");

await browser.close();
