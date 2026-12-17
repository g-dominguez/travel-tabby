import { render, screen, within } from "@testing-library/react";
import { openTab } from "./testing";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

const DASHBOARD = {
  totals: { totalCharged: 340_00, conductorShares: 140_00, owedByOthers: 200_00, received: 190_00, outstanding: 40_00 },
  travelers: [
    { travelerId: "max", name: "Max", active: false, signIn: "signedIn", shares: 100_00, repaid: 130_00, balance: -30_00, status: "Credit" },
    { travelerId: "theo", name: "Theo", active: true, signIn: "notSignedIn", shares: 100_00, repaid: 60_00, balance: 40_00, status: "Partially paid" },
    { travelerId: "uma", name: "Uma", active: true, signIn: "noEmail", shares: 0, repaid: 0, balance: 0, status: null },
  ],
};

/** Signed in to one Trip, as its Conductor or as a Traveler. Stands in for our API. */
function fakeApi({ isConductor }: { isConductor: boolean }) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ name: "Olivia" }, { name: "Theo" }, { name: "Uma" }],
    viewer: { isConductor },
    ...(isConductor && {
      travelers: [
        { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true },
        { id: "max", name: "Max", email: "max@example.com", isConductor: false, active: false },
        { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true },
        { id: "uma", name: "Uma", email: null, isConductor: false, active: true },
      ],
    }),
  };
  const requested: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/config.json") return Response.json(CONFIG);
      requested.push(url);
      if (url === "/api/me") return Response.json({ email: "someone@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === "/api/trips/europe") return Response.json(trip);
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses: [], byCategory: [] });
      if (url === "/api/trips/europe/repayments") return Response.json({ repayments: [] });
      if (url === "/api/trips/europe/balance")
        return Response.json({ totalShares: 0, totalRepaid: 0, balance: 0, status: null, howToPay: "", repayments: [] });
      if (url === "/api/trips/europe/dashboard") {
        if (!isConductor) return Response.json({ error: "only the Conductor can do that" }, { status: 403 });
        return Response.json(DASHBOARD);
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return requested;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

test("the Conductor sees the Trip's totals", async () => {
  fakeApi({ isConductor: true });
  render(<App />);
  await openTab("Expenses");

  const totals = await screen.findByRole("list", { name: "Trip totals" });
  expect(within(totals).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    // What's still owed is the ticket's large amount, on top.
    "Outstanding40.00",
    "Total charged340.00",
    "Your Shares140.00",
    "Owed by others200.00",
    "Received190.00",
  ]);
});

test("the Conductor sees a row per other Traveler, with whether they've signed in and deactivated ones marked, Credits not shown as negative", async () => {
  fakeApi({ isConductor: true });
  render(<App />);
  await openTab("Expenses");

  const table = await screen.findByRole("table", { name: "Balances by Traveler" });
  const rows = within(table)
    .getAllByRole("row")
    .slice(1) // the header
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
  expect(rows).toEqual([
    ["Max (deactivated) Signed in", "100.00", "130.00", "30.00 Credit", "Credit"],
    ["Theo Not signed in yet", "100.00", "60.00", "40.00", "Partially paid"],
    ["Uma No email yet", "0.00", "0.00", "0.00", "—"],
  ]);
  expect(table).not.toHaveTextContent("Olivia");
});

test("a Traveler gets no dashboard and never asks for one", async () => {
  const requested = fakeApi({ isConductor: false });
  render(<App />);

  // The Balance is on the Expenses tab, hidden until it's opened.
  await screen.findByRole("region", { name: "My Balance", hidden: true });
  // On any tab, shown or not.
  expect(screen.queryByRole("region", { name: "Dashboard", hidden: true })).not.toBeInTheDocument();
  expect(requested).not.toContain("/api/trips/europe/dashboard");
});
