import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

type TravelerExpense = {
  id: string;
  description: string;
  dateCharged: string;
  category: string;
  total: number;
  myShare: number;
  bookingRef: string;
  lastUpdated: string;
};

const HOTEL: TravelerExpense = {
  id: "e1",
  description: "Hotel in Lisbon",
  dateCharged: "2027-01-10",
  category: "Lodging",
  total: 300_00,
  myShare: 100_00,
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
  bookingRef: "PNR 7XK2Q",
  lastUpdated: "2027-01-05T08:00:00+00:00",
};

/** Signed in as Theo, a Traveler (not the Conductor) on one Trip. Stands in for our API. */
function fakeApi({
  expenses = [HOTEL, TRAIN],
  byCategory = [
    { category: "Lodging", amount: 100_00 },
    { category: "Trains", amount: 40_50 },
  ],
} = {}) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ name: "Olivia" }, { name: "Max" }, { name: "Theo" }],
    viewer: { isConductor: false },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/config.json") return Response.json(CONFIG);
      if (url === "/api/me") return Response.json({ email: "theo@example.com", isConductor: false });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === "/api/trips/europe") return Response.json(trip);
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses, byCategory });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

/** Opens the Expenses tab, once the Trip has loaded. */
async function openExpenses() {
  const tabs = await screen.findByRole("navigation", { name: "Screens" });
  fireEvent.click(within(tabs).getByRole("button", { name: "Expenses" }));
}

test("a Traveler sees each Expense they're in with its total, their Share, booking link and last update", async () => {
  fakeApi();
  render(<App />);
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
  fakeApi();
  render(<App />);
  await openExpenses();

  // With "All", one group per Category, in the usual Category order, each headed by its subtotal.
  const groups = await screen.findAllByRole("region", { name: /^(Lodging|Flights|Trains|Activities|Other)/ });
  expect(groups.map((g) => within(g).getByRole("heading").textContent)).toEqual(["Lodging100.00", "Trains40.50"]);
  expect(screen.getByText("Your Shares")).toHaveTextContent("Your Shares 140.50");
});

test("a Category chip shows only that Category's Expenses", async () => {
  fakeApi();
  render(<App />);
  await openExpenses();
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
  fakeApi({ expenses: [], byCategory: [] });
  render(<App />);
  await openExpenses();

  expect(await screen.findByText("Nothing for you yet.")).toBeInTheDocument();
});

test("a Traveler never asks for Expense Drafts or sees how many there are", async () => {
  fakeApi();
  render(<App />);
  await openExpenses();

  expect(await screen.findByRole("listitem", { name: "Hotel in Lisbon" })).toBeInTheDocument();
  const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
  expect(asked.filter((url) => url.includes("/drafts"))).toEqual([]);
  expect(screen.queryByText(/to review/)).not.toBeInTheDocument();
});
