import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { memoryTripApi } from "./test/memoryTripApi";
import { renderHome } from "./test/renderTrip";
import { openTab } from "./testing";

const TRIP = {
  id: "europe",
  name: "Europe 2027",
  startDate: "2027-06-01",
  endDate: "2027-06-15",
  currency: "USD",
  howToPay: "Venmo @olivia",
  roster: [{ id: "olivia", name: "Olivia" }, { id: "theo", name: "Theo" }],
};
const CONDUCTORS_TRIP = {
  ...TRIP,
  viewer: { isConductor: true, travelerId: "olivia", canWrite: true },
  travelers: [
    { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" as const },
    { id: "max", name: "Max", email: "max@example.com", isConductor: false, active: false, signIn: "signedIn" as const },
    { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "signedIn" as const },
  ],
};
const THEOS_TRIP = { ...TRIP, viewer: { isConductor: false, travelerId: "theo", canWrite: true } };
const THEOS_LINES = [{ travelerId: "olivia", name: "Olivia", balance: 40_00 }];
const DASHBOARD = {
  totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 },
  travelers: [],
};

/**
 * Signed in as Olivia, the Conductor (or as Theo), on the in-memory client. A preview as Theo gets
 * Theo's own client, answering what the API would answer Theo: each side's calls show who was asked.
 */
function fakeApi({ isConductor = true } = {}) {
  const theosView = { trip: THEOS_TRIP, derived: { lines: THEOS_LINES } };
  const own = memoryTripApi({
    me: { email: "olivia@example.com", isConductor },
    trips: [isConductor ? { trip: CONDUCTORS_TRIP, derived: { dashboard: DASHBOARD } } : theosView],
  });
  // A preview is read-only: the API tells it it can't write.
  const previewed = { ...theosView, trip: { ...THEOS_TRIP, viewer: { ...THEOS_TRIP.viewer, canWrite: false } } };
  const theo = memoryTripApi({ me: { email: "olivia@example.com", isConductor }, trips: [previewed] });
  renderHome(own, { previews: { theo } });
  return { own, theo };
}

afterEach(() => vi.unstubAllGlobals());

test("the Conductor can preview the Trip as any Traveler, and sees exactly what they see", async () => {
  const { own, theo } = fakeApi();
  await openTab("Trip");

  const picker = await screen.findByRole("combobox", { name: "Preview as" });
  // Let the Conductor's own screens finish asking first, so only the preview's requests are counted below.
  await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  // Every Traveler but the Conductor, deactivated ones too: they can still sign in.
  expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a Traveler", "Max", "Theo"]);
  const before = own.calls.length;
  fireEvent.change(picker, { target: { value: "theo" } });

  const banner = await screen.findByRole("region", { name: "Preview" });
  expect(banner).toHaveTextContent("Previewing as Theo");
  expect(banner).toHaveTextContent("Read-only");
  // Theo's line with Olivia, on their Expenses tab (hidden until it's opened).
  expect(await screen.findByRole("list", { name: "People", hidden: true })).toHaveTextContent("You owe Olivia40.00");
  // On any tab, shown or not.
  expect(screen.queryByRole("region", { name: "Dashboard", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit Trip", hidden: true })).not.toBeInTheDocument();
  // A preview is read-only: nothing to log.
  expect(screen.queryByRole("button", { name: /Add an Expense/, hidden: true })).not.toBeInTheDocument();

  // Every screen asked as Theo, and none as the Conductor.
  expect(theo.calls.length).toBeGreaterThan(0);
  expect(own.calls.length).toBe(before);
});

test("leaving the preview goes back to the Conductor's own view", async () => {
  const { own, theo } = fakeApi();
  await openTab("Trip");
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  const banner = await screen.findByRole("region", { name: "Preview" });
  await screen.findByRole("list", { name: "People", hidden: true });
  // The other tabs load too, while hidden: let them finish so only requests after the exit are counted.
  await waitFor(() => expect(screen.queryAllByRole("status", { hidden: true })).toHaveLength(0));

  const [ownBefore, theosBefore] = [own.calls.length, theo.calls.length];
  fireEvent.click(within(banner).getByRole("button", { name: "Exit preview" }));

  // The Conductor's own Dashboard (on their Expenses tab) is back.
  expect(await screen.findByRole("region", { name: "Dashboard", hidden: true })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Preview" })).not.toBeInTheDocument();
  expect(own.calls.length).toBeGreaterThan(ownBefore);
  expect(theo.calls.length).toBe(theosBefore);
});

test("a preview has no Sign out button, so a stray tap can't sign the Conductor out; leaving it brings it back", async () => {
  fakeApi();
  await openTab("Trip");
  expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();

  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  const banner = await screen.findByRole("region", { name: "Preview" });

  expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  fireEvent.click(within(banner).getByRole("button", { name: "Exit preview" }));
  expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();
});

test("a Traveler has no way to preview", async () => {
  fakeApi({ isConductor: false });

  await screen.findByRole("list", { name: "People", hidden: true });
  expect(screen.queryByRole("combobox", { name: "Preview as", hidden: true })).not.toBeInTheDocument();
});

test("a preview shows the Traveler's tabs, with the banner on every one", async () => {
  fakeApi();
  await openTab("Trip");
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  await screen.findByRole("list", { name: "People", hidden: true });

  const tabs = screen.getByRole("navigation", { name: "Screens" });
  expect(within(tabs).getAllByRole("button").map((b) => b.textContent)).toEqual(["Home", "Itinerary", "Expenses"]);
  // It opens on Home, wherever the Conductor started it from.
  expect(within(tabs).getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  for (const name of ["Itinerary", "Expenses", "Home"]) {
    fireEvent.click(within(tabs).getByRole("button", { name }));
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();
  }
  // The Conductor's own controls aren't part of what Theo sees, on any tab.
  expect(screen.queryByRole("button", { name: "New Trip", hidden: true })).not.toBeInTheDocument();
});
