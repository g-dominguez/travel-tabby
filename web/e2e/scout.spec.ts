import { expect, test } from "@playwright/test";
import { tryAs } from "./demo";

const RUNNING_BRIEF = "Four of us, New York to Lisbon by June 3"; // the sample award Brief (web/src/scout/sample.ts)

/**
 * The demo Conductor reads the sample Travel Scout (#137, ADR 0011): the Trips | Scout switch, the
 * "Sample data" note, and the running Brief's Proposals. The Briefs are bundled with the web app, so this
 * is read-only and no request goes to Scout.
 */
test("the Conductor opens the sample Scout and sees the running Brief's Proposals", async ({ page }) => {
  const toScout: string[] = [];
  page.on("request", (request) => {
    if (/scout/i.test(new URL(request.url()).hostname)) toScout.push(request.url());
  });
  await tryAs(page, "Conductor");

  await page.getByRole("button", { name: "Scout", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Travel Scout" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sample data" })).toBeVisible();
  await expect(page.getByLabel("Describe the trip")).toBeDisabled();

  await page.getByRole("button", { name: new RegExp(RUNNING_BRIEF) }).click();
  await expect(page.getByRole("heading", { level: 2, name: RUNNING_BRIEF })).toBeVisible();
  await page.getByRole("navigation", { name: "Screens" }).getByRole("button", { name: "Proposals" }).click();

  const proposals = page.getByRole("region", { name: "Proposals" });
  await expect(proposals.getByLabel("Picks")).toContainText("Fewest points");
  await proposals.getByRole("button", { name: /^New York/ }).click();
  await expect(proposals).toContainText("then train Porto to Lisbon");
  expect(toScout).toEqual([]);
});

test("the Traveler gets no Scout switch in the demo", async ({ page }) => {
  await tryAs(page, "Traveler");
  await expect(page.getByRole("button", { name: "Scout", exact: true })).toHaveCount(0);
});
