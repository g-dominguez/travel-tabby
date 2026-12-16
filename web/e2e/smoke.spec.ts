import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";

/**
 * Smoke tests for the deployed demo: the Conductor adds Expenses and records a Repayment, then the
 * demo Traveler sees their Balance move by exactly that much and only the Expense they're in.
 *
 * Safe to run again and again between the nightly resets: everything they add is named
 * "Smoke test <run>", the Balance is checked as a change from what it was when the run started
 * (not as a fixed figure), and afterAll deletes every "Smoke test" Expense and Repayment, an
 * earlier crashed run's included.
 */

const TRIP = "Lisbon & Porto"; // the seed's Trip (api/.../demo_seed.py)
const TRAVELER = "Jamie"; // the demo Traveler's name in it
const SMOKE = "Smoke test";
const run = `${SMOKE} ${Date.now().toString(36)}`;
const forJamie = `${run}: with ${TRAVELER}`;
const notForJamie = `${run}: without ${TRAVELER}`;
const SHARE = 12_34; // cents: forJamie is all Jamie's
const REPAID = 5_00;
const today = new Date().toISOString().slice(0, 10);

/** The Traveler's Balance figures when the run started, in cents. */
let before: BalanceFigures;

// One story: the Traveler's test checks what the Conductor's test did, so they run in order.
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  before = await withPage(browser, async (page) => {
    await tryAs(page, "Traveler");
    return readBalance(page);
  });
});

test.afterAll(async ({ browser }) => {
  await withPage(browser, async (page) => {
    page.on("dialog", (dialog) => dialog.accept()); // the "Delete …?" confirmations
    await tryAs(page, "Conductor");

    await openTab(page, "Expenses");
    const expenses = page.getByRole("listitem", { name: new RegExp(`^${SMOKE}`) });
    while ((await expenses.count()) > 0) {
      const name = await expenses.first().getAttribute("aria-label");
      await page.getByRole("button", { name: `Delete ${name}` }).click();
      await expect(page.getByRole("listitem", { name: name! })).toHaveCount(0);
    }

    await openTab(page, "Repayments");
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

test("the Traveler sees their updated Balance and only the Expenses they have a Share in", async ({ page }) => {
  await tryAs(page, "Traveler");

  const after = await readBalance(page);
  expect(after.shares).toBe(before.shares + SHARE);
  expect(after.repaid).toBe(before.repaid + REPAID);
  // Owed is what's left of the Shares after Repayments; a Credit shows as a negative here.
  expect(after.owed).toBe(after.shares - after.repaid);

  await openTab(page, "Expenses");
  const mine = page.getByRole("listitem", { name: forJamie });
  await expect(mine).toBeVisible();
  await expect(mine).toContainText("Your Share 12.34");
  await expect(page.getByRole("listitem", { name: notForJamie })).toHaveCount(0);
});

/** Signs in with a "Try as" button and opens the seed Trip. */
async function tryAs(page: Page, role: "Conductor" | "Traveler") {
  await page.goto("/");
  await page.getByRole("button", { name: `Try as ${role}` }).click();
  await expect(page.getByText(/^Signed in as /)).toBeVisible();
  // The app opens the newest Trip. A visitor may have made a newer one, so switch back if so.
  await expect(screens(page)).toBeVisible();
  if ((await page.getByRole("heading", { level: 1 }).textContent()) !== TRIP) {
    await openTab(page, "Trip");
    await page.getByRole("combobox", { name: "Trip", exact: true }).selectOption({ label: TRIP });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TRIP);
  }
}

function screens(page: Page): Locator {
  return page.getByRole("navigation", { name: "Screens" });
}

async function openTab(page: Page, name: string) {
  await screens(page).getByRole("button", { name, exact: true }).click();
}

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

type BalanceFigures = { owed: number; shares: number; repaid: number };

/** The figures on the Traveler's Balance ticket, in cents. */
async function readBalance(page: Page): Promise<BalanceFigures> {
  const ticket = page.getByRole("list", { name: "Your Balance" });
  await expect(ticket).toBeVisible();
  const figure = async (heading: RegExp) => {
    const text = (await ticket.getByRole("listitem").filter({ hasText: heading }).textContent())!;
    return cents(text);
  };
  const headline = (await ticket.getByRole("listitem").first().textContent())!;
  const owed = cents(headline) * (headline.startsWith("Your Credit") ? -1 : 1);
  return { owed, shares: await figure(/^Shares/), repaid: await figure(/^Repaid/) };
}

/** "Shares1,240.50" → 124050. */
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
