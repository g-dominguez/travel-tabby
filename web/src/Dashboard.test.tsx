import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { Dashboard, type DashboardData } from "./Dashboard";
import { memoryTripApi, tripFor } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import type { Trip } from "./trips";

const DASHBOARD: DashboardData = {
  totals: { totalCharged: 340_00, conductorShares: 140_00, owedByOthers: 200_00, received: 190_00, outstanding: 40_00 },
  travelers: [
    { travelerId: "max", name: "Max", active: false, signIn: "signedIn", shares: 100_00, repaid: 130_00, conductorShares: 0, conductorRepaid: 0, balance: -30_00 },
    { travelerId: "theo", name: "Theo", active: true, signIn: "notSignedIn", shares: 100_00, repaid: 60_00, conductorShares: 0, conductorRepaid: 0, balance: 40_00 },
    { travelerId: "uma", name: "Uma", active: true, signIn: "noEmail", shares: 0, repaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0 },
  ],
};

function trip(isConductor: boolean): Trip {
  return {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [
      { id: "olivia", name: "Olivia" },
      { id: "theo", name: "Theo" },
      { id: "uma", name: "Uma" },
    ],
    viewer: { isConductor },
  };
}

/** The Conductor's Dashboard, with the API's answer for it seeded. */
function showDashboard(dashboard: DashboardData = DASHBOARD) {
  const api = memoryTripApi({ trips: [{ trip: trip(true), derived: { dashboard } }] });
  render(<Dashboard api={tripFor(api, "europe")} trip={trip(true)} onSignedOut={() => {}} onOpenTraveler={() => {}} />);
}

test("the Conductor sees the Trip's totals", async () => {
  showDashboard();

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

test("the Conductor sees a row per other Traveler, with whether they've signed in and deactivated ones marked, and who owes whom", async () => {
  showDashboard();

  const table = await screen.findByRole("table", { name: "Balances by Traveler" });
  const rows = within(table)
    .getAllByRole("row")
    .slice(1) // the header
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
  expect(rows).toEqual([
    // Max overpaid, so the Conductor owes Max: never a negative amount, never a Credit.
    ["Max (deactivated) Signed in", "100.00", "130.00", "30.00 You owe them"],
    ["Theo Not signed in yet", "100.00", "60.00", "40.00"],
    ["Uma No email yet", "0.00", "0.00", "Settled up"],
  ]);
  expect(table).not.toHaveTextContent("Olivia");
});

test("a Traveler gets no dashboard and never asks for one", async () => {
  const balance = { totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] };
  const api = memoryTripApi({ trips: [{ trip: trip(false), derived: { balance } }] });
  renderTrip(api);

  // The Balance is on the Expenses tab, hidden until it's opened.
  await screen.findByRole("region", { name: "My Balance", hidden: true });
  // On any tab, shown or not.
  expect(screen.queryByRole("region", { name: "Dashboard", hidden: true })).not.toBeInTheDocument();
  expect(api.calls.map((c) => c.name)).not.toContain("dashboard");
});

test("a row shows what went the other way too, so Shares and Repaid still add up to the Balance", async () => {
  // Theo paid a 30.00 taxi with Olivia's Share 15.00 in it, and Olivia sent him 5.00 back: she still owes 10.00.
  const theo = { ...DASHBOARD.travelers[1], shares: 0, repaid: 0, conductorShares: 15_00, conductorRepaid: 5_00, balance: -10_00 };
  showDashboard({ ...DASHBOARD, travelers: [theo] });

  const table = await screen.findByRole("table", { name: "Balances by Traveler" });
  const [row] = within(table).getAllByRole("row").slice(1);
  expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "Theo Not signed in yet",
    "0.00− 15.00 yours",
    "0.00− 5.00 yours",
    "10.00 You owe them",
  ]);
});
