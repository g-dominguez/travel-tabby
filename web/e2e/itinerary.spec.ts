import { expect, test } from "@playwright/test";
import { openTab, tryAs } from "./demo";

const STOP = "Lisbon"; // the seed's first Stop
const LODGING = "Apartment in Alfama"; // its lodging, in its Group Details

/**
 * The demo Traveler reads the itinerary: opens the Itinerary tab, taps a Stop and sees its Group
 * Details. Read-only, so it's safe to run any time. It needs the seed's Lisbon Stop, which a visitor
 * signed in as the demo Conductor could delete or change until the nightly reset.
 */
test("the Traveler opens a Stop on the Itinerary tab and sees its Group Details", async ({ page }) => {
  await tryAs(page, "Traveler");

  await openTab(page, "Itinerary");
  // The Stop's card, labelled by its name; tapping the name opens its Stop page.
  const card = page.getByRole("list", { name: "Itinerary" }).getByRole("article", { name: STOP });
  await card.getByRole("button", { name: new RegExp(`^${STOP}`) }).click();

  const stopPage = page.getByRole("region", { name: STOP, exact: true });
  await expect(stopPage).toBeVisible();
  await expect(stopPage).toContainText(LODGING);
  // The seed fills in every Group Details field; a Traveler can read them but not edit them.
  for (const term of ["Lodging", "Address", "Check-in", "Wi-Fi password"]) {
    await expect(stopPage.getByRole("term").filter({ hasText: term })).toBeVisible();
  }
  await expect(stopPage.getByRole("link", { name: /Rua dos Remédios/ })).toHaveAttribute("href", /google\.com\/maps/);
  await expect(stopPage.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(stopPage.getByRole("button", { name: "Edit Group Details" })).toHaveCount(0);
});
