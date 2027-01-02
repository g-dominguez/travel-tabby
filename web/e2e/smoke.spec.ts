import { type Browser, expect, type Page, test } from "@playwright/test";
import { CONDUCTOR, openTab, TRAVELER, tryAs } from "./demo";

/**
 * Smoke tests for the deployed demo: the Conductor adds Expenses and records a Repayment, then the
 * demo Traveler sees their line with the Conductor move by exactly that much and only the Expense they're in.
 *
 * Safe to run again and again between the nightly resets: everything they add is named
 * "Smoke test <run>", the line is checked as a change from what it was when the run started
 * (not as a fixed figure), and afterAll deletes every "Smoke test" Expense and Repayment, an
 * earlier crashed run's included.
 */

const SMOKE = "Smoke test";
const run = `${SMOKE} ${Date.now().toString(36)}`;
const forJamie = `${run}: with ${TRAVELER}`;
const notForJamie = `${run}: without ${TRAVELER}`;
const SHARE = 12_34; // cents: forJamie is all Jamie's
const REPAID = 5_00;
const today = new Date().toISOString().slice(0, 10);

/** What the Traveler owed the Conductor when the run started, in cents (negative: the Conductor owed them). */
let before: number;

// One story: the Traveler's test checks what the Conductor's test did, so they run in order.
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  before = await withPage(browser, async (page) => {
    await tryAs(page, "Traveler");
    return readLine(page);
  });
});

test.afterAll(async ({ browser }) => {
  await withPage(browser, async (page) => {
    page.on("dialog", (dialog) => dialog.accept()); // the "Delete …?" confirmations
    await tryAs(page, "Conductor");

    // Wait for each list to load before counting: count() doesn't wait, so counting while the
    // list still says "Loading…" finds none and the cleanup quietly deletes nothing.
    await openTab(page, "Expenses");
    await expect(page.getByRole("button", { name: "Add an Expense" })).toBeVisible();
    const expenses = page.getByRole("listitem", { name: new RegExp(`^${SMOKE}`) });
    while ((await expenses.count()) > 0) {
      const name = await expenses.first().getAttribute("aria-label");
      await page.getByRole("button", { name: `Delete ${name}` }).click();
      await expect(page.getByRole("listitem", { name: name! })).toHaveCount(0);
    }

    await openTab(page, "Repayments");
    await expect(page.getByRole("button", { name: "Record a Repayment" })).toBeVisible();
    const repayments = page.getByRole("region", { name: "Repayments" }).getByRole("listitem").filter({ hasText: SMOKE });
    while ((await repayments.count()) > 0) {
      const left = await repayments.count();
      await repayments.first().getByRole("button", { name: /^Delete / }).click();
      await expect(repayments).toHaveCount(left - 1);
    }
  });
});

test("the Conductor adds an Expense with the Traveler in it and records their Repayment", async ({ page }) => {
  await tryAs(page, "Conductor");

  await openTab(page, "Expenses");
  await addExpense(page, { description: forJamie, total: "12.34", sharers: (name) => name === TRAVELER });
  await addExpense(page, { description: notForJamie, total: "7.00", sharers: (name) => name !== TRAVELER });
  const added = page.getByRole("list", { name: `Shares of ${forJamie}` });
  await expect(added).toContainText(TRAVELER);
  await expect(added).toContainText("12.34");

  await openTab(page, "Repayments");
  await page.getByRole("button", { name: "Record a Repayment" }).click();
  await page.getByRole("combobox", { name: "From", exact: true }).selectOption({ label: TRAVELER });
  await page.getByRole("textbox", { name: "Amount", exact: true }).fill("5.00");
  await page.getByLabel("Date paid", { exact: true }).fill(today);
  await page.getByRole("textbox", { name: "Method", exact: true }).fill("Zelle");
  await page.getByRole("textbox", { name: "Note", exact: true }).fill(run);
  await page.getByRole("button", { name: "Save Repayment" }).click();
  await expect(page.getByRole("region", { name: "Repayments" }).getByRole("listitem").filter({ hasText: run })).toBeVisible();
});

test("the Traveler sees their updated line with the Conductor and only the Expenses they have a Share in", async ({ page }) => {
  await tryAs(page, "Traveler");

  // Their new Share adds to what they owe the Conductor, and their Repayment takes off from it.
  expect(await readLine(page)).toBe(before + SHARE - REPAID);

  await page.getByRole("tab", { name: "Expenses" }).click(); // the tab opens on People
  const mine = page.getByRole("listitem", { name: forJamie });
  await expect(mine).toBeVisible();
  await expect(mine).toContainText("Your Share 12.34");
  await expect(page.getByRole("listitem", { name: notForJamie })).toHaveCount(0);
});

/** Adds an Expense, split evenly among the Travelers `sharers` picks by name. */
async function addExpense(
  page: Page,
  { description, total, sharers }: { description: string; total: string; sharers: (name: string) => boolean },
) {
  await page.getByRole("button", { name: "Add an Expense" }).click();
  await page.getByRole("textbox", { name: "Description", exact: true }).fill(description);
  await page.getByLabel("Date charged", { exact: true }).fill(today);
  await page.getByRole("textbox", { name: "Total", exact: true }).fill(total);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("Other");
  const who = page.getByRole("group", { name: "Who it's for" });
  for (const box of await who.getByRole("checkbox").all()) {
    // Each checkbox sits in a label with the Traveler's name; "Custom amounts" stays off.
    const name = (await box.locator("xpath=..").textContent())!.trim();
    if (name !== "Custom amounts") await box.setChecked(sharers(name));
  }
  await page.getByRole("button", { name: "Save Expense" }).click();
  await expect(page.getByRole("listitem", { name: description })).toBeVisible();
}

/**
 * The Traveler's line with the Conductor on their People cards, in cents: positive when they owe the
 * Conductor, negative when the Conductor owes them, 0 when they're settled up (ADR 0012).
 */
async function readLine(page: Page): Promise<number> {
  await openTab(page, "Expenses"); // People tops a Traveler's Expenses tab
  const people = page.getByRole("region", { name: "Who owes whom" });
  await expect(people).toBeVisible();
  const card = people.getByRole("button", { name: new RegExp(`You owe ${CONDUCTOR}|${CONDUCTOR} owes you`) });
  if ((await card.count()) === 0) {
    await expect(people.getByText(/Settled up with/)).toContainText(CONDUCTOR);
    return 0;
  }
  const text = (await card.textContent())!;
  return cents(text) * (text.includes(`${CONDUCTOR} owes you`) ? -1 : 1);
}

/** "You owe Morgan1,240.50" → 124050. */
function cents(text: string): number {
  const amount = /([\d,]+)\.(\d{2})/.exec(text);
  if (!amount) throw new Error(`No amount in ${JSON.stringify(text)}`);
  return Number(amount[1].replace(/,/g, "")) * 100 + Number(amount[2]);
}

async function withPage<T>(browser: Browser, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext(test.info().project.use);
  try {
    return await use(await context.newPage());
  } finally {
    await context.close();
  }
}
