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

/** Screenshot once `ready` (something only the loaded screen shows) is visible and no "Loading…" is left. */
async function shoot(page, name, ready) {
  await ready.first().waitFor();
  // Every "Loading…" message in the app is a role="status" element (Loading in web/src/ui.tsx).
  await page.waitForFunction(() => document.querySelectorAll('[role="status"]').length === 0);
  await page.screenshot({ path: out(name) });
  console.log(`docs/screenshots/${name}.png`);
}

async function tryAs(role) {
  const page = await context.newPage();
  await page.goto(base);
  await page.getByRole("button", { name: `Try as ${role}`, exact: true }).click();
  await page.getByText(/^Signed in as /).waitFor();
  return page;
}

async function openTab(page, name) {
  await page.getByRole("button", { name, exact: true }).first().click();
}

const conductor = await tryAs("Conductor");
// The Conductor's Expenses tab: the Trip's totals on top, then (scrolled down) every Expense.
await openTab(conductor, "Expenses");
await shoot(conductor, "conductor-dashboard", conductor.getByText("Outstanding", { exact: true }));
const expenseCount = conductor.getByText(/^\d+ Expenses$/);
await expenseCount.first().evaluate((count) => count.scrollIntoView({ block: "start" }));
await shoot(conductor, "conductor-expenses", expenseCount);
// The Conductor's Trips | Scout switch: the demo's sample Travel Scout (#137), its Briefs list, then the
// running award Brief's Proposals with one hub opened (the Porto landing and its train to Lisbon).
await conductor.evaluate(() => window.scrollTo(0, 0));
await conductor.getByRole("button", { name: "Scout", exact: true }).click();
await shoot(conductor, "scout-briefs", conductor.getByRole("button", { name: /New York to Lisbon/ }));
await conductor.getByRole("button", { name: /New York to Lisbon/ }).click();
await conductor.getByRole("navigation", { name: "Screens" }).getByRole("button", { name: "Proposals" }).click();
const proposals = conductor.getByRole("region", { name: "Proposals" });
await proposals.getByRole("button", { name: /^New York/ }).click();
await conductor.evaluate(() => window.scrollTo(0, 0));
await shoot(conductor, "scout-proposals", proposals.getByText(/then train Porto to Lisbon/));

await context.clearCookies();
await conductor.evaluate(() => localStorage.clear());
const traveler = await tryAs("Traveler");
await shoot(traveler, "traveler-home", traveler.getByRole("list", { name: "Stops" }));
await openTab(traveler, "Itinerary");
const lisbon = traveler.getByRole("article", { name: "Lisbon" }); // the seed's first Stop
await shoot(traveler, "traveler-itinerary", lisbon);
await lisbon.getByRole("button", { name: /^Lisbon/ }).click();
await shoot(traveler, "traveler-stop", traveler.getByRole("term").filter({ hasText: "Wi-Fi password" }));
// The same Stop scrolled to its Notes timeline (ADR 0010): the seed's busiest, with earlier notes folded away.
const stopNotes = traveler.getByRole("region", { name: "Notes", exact: true });
const earlier = stopNotes.getByRole("button", { name: /^Show \d+ earlier note/ });
await earlier.waitFor();
await stopNotes.evaluate((notes) => notes.scrollIntoView({ block: "start" }));
await shoot(traveler, "traveler-notes", earlier);
// Home again, scrolled to the Traveler's Checklist (Release B, ADR 0009).
await openTab(traveler, "Home");
const checklist = traveler.getByRole("region", { name: "Your checklist" });
await checklist.getByRole("list", { name: "Group Items" }).waitFor();
await checklist.evaluate((list) => list.scrollIntoView({ block: "start" }));
await shoot(traveler, "traveler-checklist", checklist);
// The Traveler's Expenses tab (ADR 0012): People first, a card per person they owe or who owes them
// (the seed has both ways, and one settled up), then the Expenses view with one they paid.
await openTab(traveler, "Expenses");
await traveler.evaluate(() => window.scrollTo(0, 0));
await shoot(traveler, "traveler-people", traveler.getByRole("region", { name: "Who owes whom" }).getByText(/owes you/));
await traveler.getByRole("tab", { name: "Expenses" }).click();
// Scrolled to the dinner Jamie paid: "You paid", with everyone's Share, among Expenses others paid.
const paid = traveler.getByRole("listitem").filter({ hasText: "You paid" });
await paid.first().waitFor();
await paid.first().evaluate((card) => card.scrollIntoView({ block: "center" }));
await shoot(traveler, "traveler-expenses", paid);

await browser.close();
