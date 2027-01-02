import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

type Repayment = { id: string; amount: number; date: string; method: string; note: string; lastUpdated: string; name?: string };
type Balance = {
  totalShares: number;
  totalRepaid: number;
  conductorShares: number;
  conductorRepaid: number;
  balance: number;
  howToPay: string;
  repayments: Repayment[];
};

const ZELLE: Repayment = {
  id: "r2",
  amount: 50_00,
  date: "2027-02-10",
  method: "Zelle",
  note: "Train, thanks!",
  lastUpdated: "2027-02-10T12:00:00+00:00",
};
const VENMO: Repayment = {
  id: "r1",
  amount: 70_00,
  date: "2027-02-01",
  method: "Venmo",
  note: "",
  lastUpdated: "2027-02-01T12:00:00+00:00",
};

const PARTLY_PAID: Balance = {
  totalShares: 250_00,
  totalRepaid: 120_00,
  conductorShares: 0,
  conductorRepaid: 0,
  balance: 130_00,
  howToPay: "Venmo @olivia",
  repayments: [ZELLE, VENMO],
};

/** Signed in as Theo, a Traveler (not the Conductor) on one Trip. Stands in for our API. */
function fakeApi(balance: Balance) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: balance.howToPay,
    roster: [{ name: "Olivia" }, { name: "Theo" }],
    viewer: { isConductor: false },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/config.json") return Response.json(CONFIG);
      if (url === "/api/me") return Response.json({ email: "theo@example.com", isConductor: false });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === "/api/trips/europe") return Response.json(trip);
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses: [], byCategory: [] });
      if (url === "/api/trips/europe/balance") return Response.json(balance);
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

test("a Traveler sees their Shares, what they've repaid, and what they owe", async () => {
  fakeApi(PARTLY_PAID);
  render(<App />);
  await openTab("Expenses");

  // The ticket: what they owe on top, then the stub.
  const summary = await screen.findByRole("list", { name: "Your Balance" });
  expect(within(summary).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "You owe130.00",
    "Shares250.00",
    "Repaid120.00",
  ]);
  expect(summary).not.toHaveTextContent(/Status|Partially paid/);
});

test("a Traveler's Home opens first, with the party cats on top; their Balance is on Expenses", async () => {
  fakeApi(PARTLY_PAID);
  render(<App />);

  const tabs = await screen.findByRole("navigation", { name: "Screens" });
  expect(within(tabs).getAllByRole("button").map((b) => b.textContent)).toEqual(["Home", "Itinerary", "Expenses"]);
  expect(within(tabs).getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  // The cats come first on Home, above everything else. Decorative: empty alt text, so screen readers skip it.
  const home = screen.getByRole("region", { name: "Home" });
  expect(home.firstElementChild?.tagName).toBe("IMG");
  expect(home.firstElementChild).toHaveAttribute("alt", "");
  expect(screen.queryByRole("region", { name: "My Balance" })).not.toBeInTheDocument();

  fireEvent.click(within(tabs).getByRole("button", { name: "Expenses" }));

  await screen.findByRole("list", { name: "Your Balance" });
  expect(screen.getByText("Every amount is in USD.")).toBeInTheDocument();
  expect(within(tabs).getByRole("button", { name: "Expenses" })).toHaveAttribute("aria-current", "page");
  expect(within(tabs).getByRole("button", { name: "Home" })).not.toHaveAttribute("aria-current");
});

test("a Traveler sees their Repayments newest first, and how to pay the Conductor", async () => {
  fakeApi(PARTLY_PAID);
  render(<App />);
  await openTab("Expenses");

  const history = await screen.findByRole("list", { name: "Your Repayments" });
  const rows = within(history).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("50.00");
  expect(rows[0]).toHaveTextContent("Zelle");
  expect(rows[0]).toHaveTextContent("Train, thanks!");
  expect(rows[0]).toHaveTextContent(/Updated/);
  expect(rows[1]).toHaveTextContent("70.00");
  expect(rows[1]).toHaveTextContent("Venmo");
  expect(screen.getByRole("region", { name: "My Balance" })).toHaveTextContent("Venmo @olivia");
});

test("an overpayment flips the line: the Traveler is owed the extra, not shown a negative amount or a Credit", async () => {
  fakeApi({ ...PARTLY_PAID, totalRepaid: 267_00, balance: -17_00 });
  render(<App />);
  await openTab("Expenses");

  const summary = await screen.findByRole("list", { name: "Your Balance" });
  expect(within(summary).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "You're owed17.00",
    "Shares250.00",
    "Repaid267.00",
  ]);
  expect(summary).not.toHaveTextContent(/-|Credit/);
});

test("before anything is owed or repaid the line is settled up, with no empty history", async () => {
  fakeApi({ totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] });
  render(<App />);
  await openTab("Expenses");

  const summary = await screen.findByRole("list", { name: "Your Balance" });
  expect(within(summary).getAllByRole("listitem")[0]).toHaveTextContent(/^Settled up/);
  expect(screen.getByText("No Repayments yet.")).toBeInTheDocument();
  expect(screen.queryByText(/Unpaid|Paid|Credit/)).not.toBeInTheDocument();
});

test("when the Conductor owes for something the Traveler paid, the stub shows both ways and adds up", async () => {
  // Theo paid a 30.00 taxi with Olivia's Share 15.00 in it, and Olivia sent him 5.00 back: she still owes 10.00.
  const fromOlivia = { ...VENMO, id: "r3", amount: 5_00, name: "Olivia", travelerId: "olivia" };
  fakeApi({ totalShares: 0, totalRepaid: 0, conductorShares: 15_00, conductorRepaid: 5_00, balance: -10_00, howToPay: "", repayments: [fromOlivia] });
  render(<App />);
  await openTab("Expenses");

  const summary = await screen.findByRole("list", { name: "Your Balance" });
  expect(within(summary).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "You're owed10.00",
    "Shares0.00",
    "Repaid0.00",
    "Owed to you15.00",
    "Repaid to you5.00",
  ]);
  const [received] = within(await screen.findByRole("list", { name: "Your Repayments" })).getAllByRole("listitem");
  expect(received).toHaveTextContent("From Olivia");
  expect(received).toHaveTextContent("5.00");
});
