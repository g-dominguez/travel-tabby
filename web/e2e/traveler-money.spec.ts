import { type Browser, expect, type Page, test } from "@playwright/test";
import { openTab, SECOND_TRAVELER, TRAVELER, tryAs } from "./demo";

/**
 * Traveler-paid Expenses end to end (ADR 0012): the demo Traveler logs a dinner they paid, split with
 * the second demo Traveler. The second Traveler sees "You owe Jamie" and the dinner with their Share.
 * The Payer records a Repayment from them, filled in with what they owe, and their line reads
 * "Settled up". The Conductor, who isn't in the dinner, never sees it.
 *
 * Safe to run again and again between the nightly resets, like the smoke tests: everything it writes
 * starts with "Traveler money", and afterAll deletes it all, an earlier crashed run's included. The
 * Repayment settles the whole line, seed and all, so deleting it puts the seed's line back.
 */

const PREFIX = "Traveler money";
const run = `${PREFIX} ${Date.now().toString(36)}`;
const dinner = `${run}: dinner`;
const TOTAL = "30.00"; // split evenly between the two Travelers
const SHARE = "15.00";

// One story: each test checks what the one before it did, so they run in order.
test.describe.configure({ mode: "serial" });

test.afterAll(async ({ browser }) => {
  await withPage(browser, async (page) => {
    page.on("dialog", (dialog) => dialog.accept()); // the "Delete …?" confirmation
    await tryAs(page, "Traveler");

    // The Expenses Jamie paid, from the Expenses view. Counted once the list has loaded (count() doesn't wait).
    await openExpensesView(page);
    const ours = page.getByRole("listitem", { name: new RegExp(`^${PREFIX}`) });
    while ((await ours.count()) > 0) {
      const left = await ours.count();
      await ours.first().getByRole("button", { name: "Delete", exact: true }).click();
      await expect(ours).toHaveCount(left - 1);
    }

    // A Traveler's screens have no Delete for a Repayment they recorded, so take it back through the API.
    const deleted = await page.evaluate(async (prefix) => {
      const { idToken } = JSON.parse(localStorage.getItem("travel-tabby.tokens")!);
      const call = (path: string, method = "GET") => fetch(path, { method, headers: { authorization: `Bearer ${idToken}` } });
      const { trips } = await (await call("/api/trips")).json();
      let count = 0;
      for (const trip of trips) {
        const { repayments } = await (await call(`/api/trips/${trip.id}/repayments`)).json();
        for (const r of repayments) {
          if ("sentTo" in r || !String(r.note ?? "").startsWith(prefix)) continue; // only ones Jamie received
          const answer = await call(`/api/trips/${trip.id}/repayments/${r.id}`, "DELETE");
          if (!answer.ok) throw new Error(`Couldn't delete Repayment ${r.id}: ${answer.status}`);
          count++;
        }
      }
      return count;
    }, PREFIX);
    console.log(`Deleted ${deleted} end-to-end Repayment(s).`);
  });
});

test("the Traveler logs a dinner they paid, split with another Traveler", async ({ page }) => {
  await tryAs(page, "Traveler");
  await openTab(page, "Expenses");

  await page.getByRole("button", { name: "+ Add an Expense you paid" }).click();
  const form = page.getByRole("form", { name: "Add an Expense you paid" });
  await form.getByRole("textbox", { name: "How much did you pay?" }).fill(TOTAL);
  await form.getByRole("textbox", { name: "What was it for?" }).fill(dinner);
  await form.getByRole("button", { name: "Next" }).click();

  // Everyone starts ticked: keep only the Payer ("You") and the second Traveler.
  const who = form.getByRole("group", { name: "Who it's for" });
  for (const box of await who.getByRole("checkbox").all()) {
    const name = (await box.locator("xpath=..").textContent())!.trim();
    if (name !== "Custom amounts") await box.setChecked(name === "You" || name === SECOND_TRAVELER);
  }
  await expect(who).toContainText(`${SECOND_TRAVELER} ${SHARE}`); // the API's split, shown before saving
  await form.getByRole("button", { name: "Next" }).click();
  await form.getByRole("button", { name: "Save Expense" }).click();

  await openExpensesView(page);
  const saved = page.getByRole("listitem", { name: dinner });
  await expect(saved).toContainText("You paid");
  await expect(saved.getByRole("list", { name: "Shares" })).toContainText(`${SECOND_TRAVELER} ${SHARE}`);
});

test("the other Traveler sees they owe the Payer, and the dinner with their Share", async ({ page }) => {
  await tryAs(page, "another Traveler");
  await openTab(page, "Expenses"); // opens on People

  await expect(people(page).getByRole("button", { name: new RegExp(`You owe ${TRAVELER}`) })).toBeVisible();

  await openExpensesView(page);
  const theirs = page.getByRole("listitem", { name: dinner });
  await expect(theirs).toContainText(`Paid by ${TRAVELER}`);
  await expect(theirs).toContainText(`Your Share ${SHARE}`);
});

test("the Payer records a Repayment from them, and the line reads Settled up", async ({ page }) => {
  await tryAs(page, "Traveler");
  await openTab(page, "Expenses");

  await people(page).getByRole("button", { name: new RegExp(`${SECOND_TRAVELER} owes you`) }).click();
  const record = page.getByRole("form", { name: `Record a Repayment from ${SECOND_TRAVELER}` });
  // Filled in with everything they owe, the seed's part too: the whole line.
  await expect(record.getByRole("textbox", { name: "Amount" })).not.toHaveValue("");
  await record.getByRole("textbox", { name: "Method" }).fill("Venmo");
  await record.getByRole("textbox", { name: "Note" }).fill(run);
  await record.getByRole("button", { name: "Save Repayment" }).click();

  await expect(people(page).getByText(/Settled up with/)).toContainText(SECOND_TRAVELER);
  await expect(people(page).getByRole("button", { name: new RegExp(SECOND_TRAVELER) })).toHaveCount(0);
});

test("the Conductor, who isn't in the dinner, doesn't see it", async ({ page }) => {
  await tryAs(page, "Conductor");
  await openTab(page, "Expenses");

  // Wait for the list before looking for what isn't there: the button shows once it has loaded.
  await expect(page.getByRole("button", { name: "Add an Expense" })).toBeVisible();
  await expect(page.getByRole("listitem", { name: dinner })).toHaveCount(0);
});

/** The People view of a Traveler's Expenses tab, once loaded. */
function people(page: Page) {
  return page.getByRole("region", { name: "Who owes whom" });
}

/** Switches a Traveler's Expenses tab to its Expenses view and waits for the list. */
async function openExpensesView(page: Page) {
  await openTab(page, "Expenses");
  await page.getByRole("tab", { name: "Expenses" }).click();
  // The (screen-reader-only) heading is there once the list has loaded.
  await expect(page.getByRole("heading", { name: "Your Expenses" })).toBeAttached();
}

async function withPage<T>(browser: Browser, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext(test.info().project.use);
  try {
    return await use(await context.newPage());
  } finally {
    await context.close();
  }
}
