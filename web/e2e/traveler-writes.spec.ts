import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { openTab, TRAVELER, tryAs } from "./demo";

/**
 * Release B end to end (ADR 0009): the demo Traveler writes a Private note on a Plan, ticks a Group
 * Item and adds a Shared Checklist item. Then the Conductor sees the Shared item and the tick, and
 * not the Private note: the API never sends it to anyone but its author.
 *
 * Safe to run again and again between the nightly resets, like the smoke tests: everything it writes
 * starts with "End-to-end", the Group Item it ticks is one it adds itself (so it doesn't need the
 * newest seed, and leaves the seed's ticks alone), and afterAll deletes it all, an earlier crashed
 * run's included. The seed gives Jamie no note on PLAN, so writing one there overwrites nothing.
 */

const PREFIX = "End-to-end";
const run = `${PREFIX} ${Date.now().toString(36)}`;
const PLAN = "Port cellars in Gaia"; // a seed Plan (api/.../demo_seed.py)
const privateNote = `${run}: private note`;
const sharedItem = `${run}: shared item`;
const groupItem = `${run}: group item`;

// One story: each test checks what the one before it did, so they run in order.
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  await withPage(browser, async (page) => {
    await tryAs(page, "Conductor");
    await openTab(page, "Trip");
    const list = checklist(page);
    await list.getByRole("textbox", { name: "New Group Item" }).fill(groupItem);
    await list.getByRole("button", { name: "Add for everyone" }).click();
    await expect(list.getByRole("checkbox", { name: groupItem })).toBeVisible();
  });
});

test.afterAll(async ({ browser }) => {
  // The Traveler takes back what they wrote. Counted only once each list has loaded (count() doesn't wait).
  await withPage(browser, async (page) => {
    await tryAs(page, "Traveler");
    const note = await openPlanNotes(page);
    if (await note.getByText(new RegExp(`^${PREFIX}`)).isVisible()) {
      // Saving an empty note deletes it.
      await note.getByRole("button", { name: "Edit" }).click();
      await note.getByRole("textbox", { name: "Note" }).fill("");
      await note.getByRole("button", { name: "Save" }).click();
      await expect(note.getByRole("button", { name: "Add a note" })).toBeVisible();
    }

    await openTab(page, "Home");
    const list = checklist(page);
    await expect(list.getByRole("textbox", { name: "New item" })).toBeVisible();
    const mine = list.getByRole("button", { name: new RegExp(`^Delete ${PREFIX}`) });
    while ((await mine.count()) > 0) {
      const left = await mine.count();
      await mine.first().click();
      await expect(mine).toHaveCount(left - 1);
    }
  });

  // The Conductor deletes the Group Items, and everyone's ticks on them go too.
  await withPage(browser, async (page) => {
    page.on("dialog", (dialog) => dialog.accept()); // the "Delete …?" confirmation
    await tryAs(page, "Conductor");
    await openTab(page, "Trip");
    const list = checklist(page);
    await expect(list.getByRole("textbox", { name: "New Group Item" })).toBeVisible();
    const ours = list.getByRole("button", { name: new RegExp(`^Delete Group Item: ${PREFIX}`) });
    while ((await ours.count()) > 0) {
      const left = await ours.count();
      await ours.first().click();
      await expect(ours).toHaveCount(left - 1);
    }
  });
});

test("the Traveler writes a Private note on a Plan, ticks a Group Item and shares a Checklist item", async ({ page }) => {
  await tryAs(page, "Traveler");

  const note = await openPlanNotes(page);
  await note.getByRole("button", { name: "Add a note" }).click();
  await note.getByRole("textbox", { name: "Note" }).fill(privateNote);
  await expect(note.getByRole("checkbox", { name: "Share with everyone on the Trip" })).not.toBeChecked();
  await note.getByRole("button", { name: "Save" }).click();
  await expect(note.getByText(privateNote)).toBeVisible();
  await expect(note.getByText("Private: only you can see this.")).toBeVisible();

  await openTab(page, "Home");
  const list = checklist(page);
  const tick = list.getByRole("list", { name: "Group Items" }).getByRole("checkbox", { name: groupItem });
  // The box shows the tick once the API has saved it, so click and wait rather than check().
  await tick.click();
  await expect(tick).toBeChecked();

  await list.getByRole("textbox", { name: "New item" }).fill(sharedItem);
  await list.getByRole("checkbox", { name: "Share with everyone on the Trip" }).check();
  await list.getByRole("button", { name: "Add", exact: true }).click();
  await expect(list.getByRole("listitem").filter({ hasText: sharedItem })).toContainText("Shared");
});

test("the Conductor sees the Traveler's Shared item and tick, but not their Private note", async ({ page }) => {
  await tryAs(page, "Conductor");

  await openTab(page, "Trip");
  const list = checklist(page);
  const shared = list.getByRole("region", { name: "Shared by others" }).getByRole("listitem").filter({ hasText: sharedItem });
  await expect(shared).toContainText(TRAVELER);
  // The Conductor's line under a Group Item names who hasn't ticked it yet: no longer Jamie.
  const ticked = list.getByRole("list", { name: "Group Items" }).getByRole("listitem").filter({ hasText: groupItem });
  await expect(ticked).toContainText(/ of \d+/);
  await expect(ticked).not.toContainText(TRAVELER);

  const note = await openPlanNotes(page);
  // The Conductor's own note has loaded, and with it every note they're sent: Jamie's isn't one of them.
  await expect(note).toBeVisible();
  await expect(planRow(page)).not.toContainText(privateNote);
});

/** The Checklist card: on a Traveler's Home, and the Conductor's Trip tab. */
function checklist(page: Page): Locator {
  return page.getByRole("region", { name: "Your checklist" });
}

/** PLAN's row on the Itinerary tab. Its Stop's item holds it too, so take the innermost: the last in page order. */
function planRow(page: Page): Locator {
  return page
    .getByRole("list", { name: "Itinerary" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: PLAN, exact: true }) })
    .last();
}

/** Opens PLAN on the Itinerary tab and returns its "Your note" card, once loaded. */
async function openPlanNotes(page: Page): Promise<Locator> {
  await openTab(page, "Itinerary");
  await planRow(page).getByRole("button", { name: PLAN, exact: true }).click();
  const note = planRow(page).getByRole("region", { name: "Your note" });
  await expect(note).toBeVisible();
  return note;
}

async function withPage<T>(browser: Browser, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext(test.info().project.use);
  try {
    return await use(await context.newPage());
  } finally {
    await context.close();
  }
}
