import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { MyBalance } from "./MyBalance";
import type { MyBalance as Balance, Repayment } from "./repayments";
import { memoryTripApi, tripFor } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import type { Trip } from "./trips";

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

function trip(howToPay: string): Trip {
  return {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay,
    roster: [
      { id: "olivia", name: "Olivia" },
      { id: "theo", name: "Theo" },
    ],
    viewer: { isConductor: false },
  };
}

/** Theo's Balance, a Traveler (not the Conductor), with the API's answer for it seeded. */
function showBalance(balance: Balance) {
  const api = memoryTripApi({ trips: [{ trip: trip(balance.howToPay), derived: { balance } }] });
  render(<MyBalance api={tripFor(api, "europe")} trip={trip(balance.howToPay)} onSignedOut={() => {}} />);
}

test("a Traveler sees their Shares, what they've repaid, and what they owe", async () => {
  showBalance(PARTLY_PAID);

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
  renderTrip(memoryTripApi({ trips: [{ trip: trip(PARTLY_PAID.howToPay), derived: { balance: PARTLY_PAID } }] }));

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
  showBalance(PARTLY_PAID);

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
  showBalance({ ...PARTLY_PAID, totalRepaid: 267_00, balance: -17_00 });

  const summary = await screen.findByRole("list", { name: "Your Balance" });
  expect(within(summary).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "You're owed17.00",
    "Shares250.00",
    "Repaid267.00",
  ]);
  expect(summary).not.toHaveTextContent(/-|Credit/);
});

test("before anything is owed or repaid the line is settled up, with no empty history", async () => {
  showBalance({ totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] });

  const summary = await screen.findByRole("list", { name: "Your Balance" });
  expect(within(summary).getAllByRole("listitem")[0]).toHaveTextContent(/^Settled up/);
  expect(screen.getByText("No Repayments yet.")).toBeInTheDocument();
  expect(screen.queryByText(/Unpaid|Paid|Credit/)).not.toBeInTheDocument();
});

test("when the Conductor owes for something the Traveler paid, the stub shows both ways and adds up", async () => {
  // Theo paid a 30.00 taxi with Olivia's Share 15.00 in it, and Olivia sent him 5.00 back: she still owes 10.00.
  const fromOlivia = { ...VENMO, id: "r3", amount: 5_00, name: "Olivia", travelerId: "olivia" };
  showBalance({ totalShares: 0, totalRepaid: 0, conductorShares: 15_00, conductorRepaid: 5_00, balance: -10_00, howToPay: "", repayments: [fromOlivia] });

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
