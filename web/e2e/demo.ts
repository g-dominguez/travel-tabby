import { expect, type Locator, type Page } from "@playwright/test";

/** Helpers the end-to-end tests share. They run against the deployed demo and its seed (api/.../demo_seed.py). */

export const TRIP = "Lisbon & Porto"; // the seed's Trip
export const TRAVELER = "Jamie"; // the demo Traveler's name in it
export const CONDUCTOR = "Morgan"; // the demo Conductor's name in it
export const SECOND_TRAVELER = "Priya"; // the second demo Traveler, behind "Try as another Traveler"

/** Signs in with a "Try as" button and opens the seed Trip. */
export async function tryAs(page: Page, role: "Conductor" | "Traveler" | "another Traveler") {
  await page.goto("/");
  await page.getByRole("button", { name: `Try as ${role}`, exact: true }).click();
  await expect(page.getByText(/^Signed in as /)).toBeVisible();
  // The app opens the newest Trip. A visitor may have made a newer one, so switch back if so.
  await expect(screens(page)).toBeVisible();
  if ((await page.getByRole("heading", { level: 1 }).textContent()) !== TRIP) {
    // The switcher is on the Conductor's Trip tab, and at the bottom of a Traveler's Home.
    await openTab(page, role === "Conductor" ? "Trip" : "Home");
    await page.getByRole("combobox", { name: "Trip", exact: true }).selectOption({ label: TRIP });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TRIP);
  }
}

export function screens(page: Page): Locator {
  return page.getByRole("navigation", { name: "Screens" });
}

export async function openTab(page: Page, name: string) {
  await screens(page).getByRole("button", { name, exact: true }).click();
}
