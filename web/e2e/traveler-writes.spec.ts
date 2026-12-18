import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { openTab, TRAVELER, tryAs } from "./demo";

/**
 * Release B end to end (ADR 0009, ADR 0010): the demo Traveler adds two notes on a Plan and sees both in
 * its Notes timeline, then edits the second and shares it. They tick a Group Item and add a Shared
 * Checklist item. Then the Conductor sees the Shared note, the Shared item and the tick, and not the
 * Private note: the API never sends it to anyone but its author. Last, the Traveler deletes the
 * Shared note.
 *
 * Safe to run again and again between the nightly resets, like the smoke tests: everything it writes
 * starts with "End-to-end", the Group Item it ticks is one it adds itself (so it doesn't need the
 * newest seed, and leaves the seed's ticks alone), and afterAll deletes it all, an earlier crashed
 * run's included. Adding a note never replaces another, so the seed's notes on PLAN stay as they are.
 */

const PREFIX = "End-to-end";
const run = `${PREFIX} ${Date.now().toString(36)}`;
const PLAN = "Port cellars in Gaia"; // a seed Plan (api/.../demo_seed.py)
const privateNote = `${run}: private note`;
const secondNote = `${run}: second note`;
const sharedNote = `${run}: shared note, edited`;
const sharedItem = `${run}: shared item`;
const groupItem = `${run}: group item`;

// One story: each test checks what the one before it did, so they run in order.
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  await withPage(browser, async (page) => {
    await tryAs(page, "Conductor");
    await openTab(page, "Home");
    const list = checklist(page);
    await list.getByRole("textbox", { name: "New Group Item" }).fill(groupItem);
    await list.getByRole("button", { name: "Add for everyone" }).click();
    await expect(list.getByRole("checkbox", { name: groupItem })).toBeVisible();
  });
});

test.afterAll(async ({ browser }) => {
  // The Traveler takes back what they wrote. Counted only once each list has loaded (count() doesn't wait).
  await withPage(browser, async (page) => {
    page.on("dialog", (dialog) => dialog.accept()); // the "Delete your note …?" confirmation
    await tryAs(page, "Traveler");
    const notes = await openPlanNotes(page);
    const earlier = notes.getByRole("button", { name: /^Show \d+ earlier note/ });
    if (await earlier.isVisible()) await earlier.click();
    const ours = notes.getByRole("article").filter({ hasText: PREFIX });
    while ((await ours.count()) > 0) {
      const left = await ours.count();
      await ours.first().getByRole("button", { name: "Delete", exact: true }).click();
      await expect(ours).toHaveCount(left - 1);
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
    await openTab(page, "Home");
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

test("the Traveler adds two notes on a Plan, edits and shares one, ticks a Group Item and shares a Checklist item", async ({
  page,
}) => {
  await tryAs(page, "Traveler");

  const notes = await openPlanNotes(page);
  await addNote(notes, privateNote);
  await addNote(notes, secondNote);
  // Both in one timeline, oldest first, and each starts Private.
  const ours = notes.getByRole("article").filter({ hasText: run });
  await expect(ours).toHaveText([new RegExp(privateNote), new RegExp(secondNote)]);
  await expect(ours.nth(0)).toContainText("Private, only you");
  await expect(ours.nth(1)).toContainText("Private, only you");

  // Edit the second one: it keeps its place, after the first.
  await ours.nth(1).getByRole("button", { name: "Edit", exact: true }).click();
  await ours.nth(1).getByRole("textbox", { name: "Note" }).fill(sharedNote);
  await ours.nth(1).getByRole("button", { name: "Save", exact: true }).click();
  await expect(ours).toHaveText([new RegExp(privateNote), new RegExp(sharedNote)]);

  // Share it. The first stays Private.
  const shared = notes.getByRole("article").filter({ hasText: sharedNote });
  await shared.getByRole("button", { name: "Share it", exact: true }).click();
  await expect(shared.getByRole("button", { name: "Make it private", exact: true })).toBeVisible();
  await expect(shared).not.toContainText("Private, only you");
  await expect(notes.getByRole("article").filter({ hasText: privateNote })).toContainText("Private, only you");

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

test("the Conductor sees the Traveler's Shared note, item and tick, but not their Private note", async ({ page }) => {
  await tryAs(page, "Conductor");

  await openTab(page, "Home");
  const list = checklist(page);
  const shared = list.getByRole("region", { name: "Shared by others" }).getByRole("listitem").filter({ hasText: sharedItem });
  await expect(shared).toContainText(TRAVELER);
  // The Conductor's line under a Group Item names who hasn't ticked it yet: no longer Jamie.
  const ticked = list.getByRole("list", { name: "Group Items" }).getByRole("listitem").filter({ hasText: groupItem });
  await expect(ticked).toContainText(/ of \d+/);
  await expect(ticked).not.toContainText(TRAVELER);

  // The timeline has loaded, and with it every note the Conductor is sent: Jamie's Private one isn't one of them.
  const notes = await openPlanNotes(page);
  const earlier = notes.getByRole("button", { name: /^Show \d+ earlier note/ });
  if (await earlier.isVisible()) await earlier.click();
  await expect(notes.getByRole("article").filter({ hasText: sharedNote })).toContainText(TRAVELER);
  await expect(planRow(page)).not.toContainText(privateNote);
});

test("the Traveler deletes their Shared note and keeps the Private one", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept()); // the "Delete your note …?" confirmation
  await tryAs(page, "Traveler");

  const notes = await openPlanNotes(page);
  const earlier = notes.getByRole("button", { name: /^Show \d+ earlier note/ });
  if (await earlier.isVisible()) await earlier.click();
  await notes.getByRole("article").filter({ hasText: sharedNote }).getByRole("button", { name: "Delete", exact: true }).click();

  await expect(notes.getByRole("article").filter({ hasText: sharedNote })).toHaveCount(0);
  await expect(notes.getByRole("article").filter({ hasText: privateNote })).toBeVisible();
});

/** Adds a note to a Notes timeline, left Private as a new note starts, and waits until it shows. */
async function addNote(notes: Locator, text: string): Promise<void> {
  await notes.getByRole("textbox", { name: "Add a note" }).fill(text);
  await expect(notes.getByRole("checkbox", { name: "Share it with the Trip" })).not.toBeChecked();
  await notes.getByRole("button", { name: "Add", exact: true }).click();
  await expect(notes.getByRole("article").filter({ hasText: text })).toBeVisible();
}

/** The Checklist card, on everyone's Home. */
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

/** Opens PLAN on the Itinerary tab and returns its Notes timeline, once loaded. */
async function openPlanNotes(page: Page): Promise<Locator> {
  await openTab(page, "Itinerary");
  await planRow(page).getByRole("button", { name: PLAN, exact: true }).click();
  const notes = planRow(page).getByRole("region", { name: "Notes", exact: true });
  await expect(notes).toBeVisible();
  return notes;
}

async function withPage<T>(browser: Browser, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext(test.info().project.use);
  try {
    return await use(await context.newPage());
  } finally {
    await context.close();
  }
}
