import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { MyExpenses as MyExpensesData, TravelerExpense } from "./expenses";
import { MyExpenses } from "./MyExpenses";
import { memoryTripApi, tripFor } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import type { Trip } from "./trips";

const HOTEL: TravelerExpense = {
  id: "e1",
  description: "Hotel in Lisbon",
  dateCharged: "2027-01-10",
  category: "Lodging",
  total: 300_00,
  myShare: 100_00,
  shares: [{ travelerId: "theo", name: "Theo", amount: 100_00 }],
  paidBy: { travelerId: "olivia", name: "Olivia" },
  bookingRef: "https://example.com/booking/123",
  lastUpdated: "2027-01-10T12:00:00+00:00",
};

const TRAIN: TravelerExpense = {
  id: "e2",
  description: "Train to Porto",
  dateCharged: "2027-01-05",
  category: "Trains",
  total: 81_00,
  myShare: 40_50,
  shares: [{ travelerId: "theo", name: "Theo", amount: 40_50 }],
  paidBy: { travelerId: "olivia", name: "Olivia" },
  bookingRef: "PNR 7XK2Q",
  lastUpdated: "2027-01-05T08:00:00+00:00",
};

const TRIP: Trip = {
  id: "europe",
  name: "Europe 2027",
  startDate: "2027-06-01",
  endDate: "2027-06-15",
  currency: "USD",
  howToPay: "Venmo @olivia",
  roster: [
    { id: "olivia", name: "Olivia" },
    { id: "max", name: "Max" },
    { id: "theo", name: "Theo" },
  ],
  viewer: { isConductor: false, travelerId: "theo", canWrite: true },
};

const BALANCE = { totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] };

/** Signed in as Theo, a Traveler (not the Conductor), with the API's answer about their Expenses seeded. */
function fakeApi({
  expenses = [HOTEL, TRAIN],
  byCategory = [
    { category: "Lodging", amount: 100_00 },
    { category: "Trains", amount: 40_50 },
  ],
}: Partial<MyExpensesData> = {}) {
  return memoryTripApi({ trips: [{ trip: TRIP, derived: { myExpenses: { expenses, byCategory }, balance: BALANCE } }] });
}

/** Theo's Expenses tab on its own. */
function showExpenses(api = fakeApi()) {
  render(<MyExpenses api={tripFor(api, "europe")} you="theo" onSignedOut={() => {}} />);
}

/** Opens the Expenses tab, once the Trip has loaded, then its Expenses view (it opens on People). */
async function openExpenses() {
  const tabs = await screen.findByRole("navigation", { name: "Screens" });
  fireEvent.click(within(tabs).getByRole("button", { name: "Expenses" }));
  fireEvent.click(await screen.findByRole("tab", { name: "Expenses" }));
}

test("a Traveler sees each Expense they're in with its total, their Share, booking link and last update", async () => {
  renderTrip(fakeApi());
  await openExpenses();

  const hotel = await screen.findByRole("listitem", { name: "Hotel in Lisbon" });
  expect(hotel).toHaveTextContent("Total 300.00");
  expect(hotel).toHaveTextContent("Your Share 100.00");
  expect(screen.getByRole("region", { name: /^Lodging/ })).toContainElement(hotel);
  expect(within(hotel).getByRole("link", { name: "https://example.com/booking/123" })).toBeInTheDocument();
  expect(hotel).toHaveTextContent(/Updated/);
  expect(screen.getByRole("listitem", { name: "Train to Porto" })).toHaveTextContent("Your Share 40.50");

  // Nothing for managing Expenses: that's the Conductor's job.
  expect(screen.queryByRole("button", { name: "Add an Expense" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
});

test("a Traveler sees their own Shares added up by Category, and their total", async () => {
  showExpenses();

  // With "All", one group per Category, in the usual Category order, each headed by its subtotal.
  const groups = await screen.findAllByRole("region", { name: /^(Lodging|Flights|Trains|Activities|Other)/ });
  expect(groups.map((g) => within(g).getByRole("heading").textContent)).toEqual(["Lodging100.00", "Trains40.50"]);
  expect(screen.getByText("Your Shares")).toHaveTextContent("Your Shares 140.50");
});

test("a Category chip shows only that Category's Expenses", async () => {
  showExpenses();
  const chips = await screen.findByRole("group", { name: "Category" });
  expect(within(chips).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");

  fireEvent.click(within(chips).getByRole("button", { name: "Trains" }));

  expect(within(chips).getByRole("button", { name: "Trains" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("listitem", { name: "Train to Porto" })).toBeInTheDocument();
  expect(screen.queryByRole("listitem", { name: "Hotel in Lisbon" })).not.toBeInTheDocument();
  expect(screen.getByText("Your Shares")).toHaveTextContent("Your Shares 40.50");

  fireEvent.click(within(chips).getByRole("button", { name: "Flights" }));
  expect(screen.getByText("Nothing in Flights yet.")).toBeInTheDocument();
});

test("a Traveler with no Expenses is told so", async () => {
  showExpenses(fakeApi({ expenses: [], byCategory: [] }));

  expect(await screen.findByText("Nothing for you yet.")).toBeInTheDocument();
});

test("a Traveler never asks for Expense Drafts or sees how many there are", async () => {
  const api = fakeApi();
  renderTrip(api);
  await openExpenses();

  expect(await screen.findByRole("listitem", { name: "Hotel in Lisbon" })).toBeInTheDocument();
  expect(api.calls.map((c) => c.name)).not.toContain("drafts");
  expect(screen.queryByText(/to review/)).not.toBeInTheDocument();
});
