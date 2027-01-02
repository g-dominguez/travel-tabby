import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { MyExpenses, TravelerExpense } from "./expenses";
import type { Line, ListedRepayment } from "./repayments";
import { Refused } from "./tripApi";
import { memoryTripApi, tripFor } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import { TravelerMoney } from "./TravelerMoney";
import type { Trip } from "./trips";

/** Theo, a Traveler, on a Trip Olivia conducts (ADR 0012: anyone can pay, lines are per pair). */
const TRIP: Trip = {
  id: "europe",
  name: "Europe 2027",
  startDate: "2027-06-01",
  endDate: "2027-06-15",
  currency: "USD",
  howToPay: "Venmo @olivia",
  roster: [
    { id: "olivia", name: "Olivia" },
    { id: "theo", name: "Theo" },
    { id: "sam", name: "Sam" },
    { id: "priya", name: "Priya" },
    { id: "ana", name: "Ana" },
    { id: "ben", name: "Ben" },
  ],
  viewer: { isConductor: false, travelerId: "theo", canWrite: true },
};

const LINES: Line[] = [
  { travelerId: "olivia", name: "Olivia", balance: 84_50 },
  { travelerId: "sam", name: "Sam", balance: 28_00 },
  { travelerId: "priya", name: "Priya", balance: -12_00 },
  { travelerId: "ana", name: "Ana", balance: 0 },
  { travelerId: "ben", name: "Ben", balance: 0 },
];

const DINNER: TravelerExpense = {
  id: "dinner",
  description: "Dinner at Ramiro",
  dateCharged: "2027-06-04",
  category: "Food",
  total: 120_00,
  bookingRef: "",
  lastUpdated: "2027-06-04T22:00:00+00:00",
  paidBy: { travelerId: "theo", name: "Theo" },
  myShare: 40_00,
  shares: [
    { travelerId: "theo", name: "Theo", amount: 40_00 },
    { travelerId: "sam", name: "Sam", amount: 40_00 },
    { travelerId: "priya", name: "Priya", amount: 40_00 },
  ],
  privateNote: "Priya had the extra prawns",
};

const TRAM: TravelerExpense = {
  id: "tram",
  description: "Tram 28 tickets",
  dateCharged: "2027-06-04",
  category: "Activities",
  total: 18_00,
  bookingRef: "",
  lastUpdated: "2027-06-04T10:00:00+00:00",
  paidBy: { travelerId: "sam", name: "Sam" },
  myShare: 6_00,
  shares: [{ travelerId: "theo", name: "Theo", amount: 6_00 }],
};

const MY_EXPENSES: MyExpenses = {
  expenses: [DINNER, TRAM],
  byCategory: [
    { category: "Activities", amount: 6_00 },
    { category: "Food", amount: 40_00 },
  ],
};

/** Priya repaid Theo once already; Theo repaid Sam once. */
const FROM_PRIYA: ListedRepayment = {
  id: "r1",
  travelerId: "priya",
  name: "Priya",
  amount: 20_00,
  date: "2027-06-05",
  method: "Cash",
  note: "",
  lastUpdated: "2027-06-05T09:00:00+00:00",
};
const TO_SAM: ListedRepayment = {
  id: "r2",
  sentTo: { travelerId: "sam", name: "Sam" },
  amount: 10_00,
  date: "2027-06-06",
  method: "Venmo",
  note: "",
  lastUpdated: "2027-06-06T09:00:00+00:00",
};

function fakeApi({
  lines = LINES,
  myExpenses = MY_EXPENSES,
  repayments = [TO_SAM, FROM_PRIYA],
}: { lines?: Line[]; myExpenses?: MyExpenses; repayments?: ListedRepayment[] } = {}) {
  return memoryTripApi({
    me: { email: "theo@example.com", isConductor: false },
    trips: [{ trip: TRIP, repayments, derived: { lines, myExpenses } }],
  });
}

function show(api = fakeApi(), trip: Trip = TRIP) {
  render(<TravelerMoney api={tripFor(api, "europe")} trip={trip} onSignedOut={() => {}} />);
}

async function openPerson(name: RegExp) {
  fireEvent.click(within(await people()).getByRole("button", { name }));
  return screen.findByRole("region", { name: /owe/ });
}

function people() {
  return screen.findByRole("list", { name: "People" });
}

function openExpensesView() {
  fireEvent.click(screen.getByRole("tab", { name: "Expenses" }));
}

test("a Traveler's Expenses tab opens on People, one card per person they owe or who owes them", async () => {
  renderTrip(fakeApi());
  const tabs = await screen.findByRole("navigation", { name: "Screens" });
  fireEvent.click(within(tabs).getByRole("button", { name: "Expenses" }));

  expect(await screen.findByRole("tab", { name: "People" })).toHaveAttribute("aria-selected", "true");
  const cards = within(await people()).getAllByRole("listitem");
  expect(cards.map((card) => card.textContent)).toEqual([
    expect.stringContaining("You owe Olivia84.50"),
    expect.stringContaining("You owe Sam28.00"),
    expect.stringContaining("Priya owes you12.00"),
  ]);
});

test("everyone settled up with goes in one line, not a card each", async () => {
  show();
  const cards = within(await people()).getAllByRole("listitem");
  expect(cards).toHaveLength(3);
  expect(screen.getByText("Settled up with Ana and Ben")).toBeInTheDocument();
});

test("a line someone owes the Traveler offers to record their Repayment", async () => {
  show();
  const cards = within(await people()).getAllByRole("listitem");
  expect(within(cards[2]).getByText("Record a Repayment")).toBeInTheDocument();
  expect(within(cards[0]).queryByText("Record a Repayment")).not.toBeInTheDocument();
});

test("with nothing shared yet, People says so", async () => {
  show(fakeApi({ lines: [] }));
  expect(await screen.findByText("Nothing shared with anyone yet.")).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "People" })).not.toBeInTheDocument();
});

test("when every line is settled, only the settled line shows", async () => {
  show(fakeApi({ lines: [{ travelerId: "olivia", name: "Olivia", balance: 0 }] }));
  expect(await screen.findByText("Settled up with Olivia")).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "People" })).not.toBeInTheDocument();
});

test("the lines failing to load is said plainly", async () => {
  const api = fakeApi();
  api.fail("myLines", new Error("boom"));
  show(api);
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load who owes whom.");
});

test("the Expenses view lists each Expense with who paid it", async () => {
  show();
  openExpensesView();
  const dinner = await screen.findByRole("listitem", { name: "Dinner at Ramiro" });
  const tram = screen.getByRole("listitem", { name: "Tram 28 tickets" });
  expect(within(dinner).getByText("You paid")).toBeInTheDocument();
  expect(within(tram).getByText("Paid by Sam")).toBeInTheDocument();
  expect(within(tram).getByText("6.00")).toBeInTheDocument();
});

test("on an Expense the Traveler paid they see every Share and their private note; on another, neither", async () => {
  show();
  openExpensesView();
  const dinner = await screen.findByRole("listitem", { name: "Dinner at Ramiro" });
  const shares = within(within(dinner).getByRole("list", { name: "Shares" })).getAllByRole("listitem");
  expect(shares.map((share) => share.textContent)).toEqual(["Theo 40.00", "Sam 40.00", "Priya 40.00"]);
  expect(within(dinner).getByText("Priya had the extra prawns")).toBeInTheDocument();
  const tram = screen.getByRole("listitem", { name: "Tram 28 tickets" });
  expect(within(tram).queryByRole("list", { name: "Shares" })).not.toBeInTheDocument();
});

test("a preview says some of the Traveler's Expenses aren't shown", async () => {
  show(fakeApi({ myExpenses: { ...MY_EXPENSES, someHiddenInPreview: true } }));
  openExpensesView();
  expect(await screen.findByText(/Some of their Expenses aren't shown/)).toBeInTheDocument();
});

test("outside a preview there's no such note", async () => {
  show();
  openExpensesView();
  await screen.findByRole("listitem", { name: "Dinner at Ramiro" });
  expect(screen.queryByText(/aren't shown/)).not.toBeInTheDocument();
});

test("tapping a person opens their page: the line, and the Expenses and Repayments between you", async () => {
  show();
  const page = await openPerson(/Sam/);

  expect(within(page).getByRole("heading", { level: 2 })).toHaveTextContent("You owe Sam28.00");
  const between = within(screen.getByRole("list", { name: "Between you and Sam" })).getAllByRole("listitem");
  expect(between.map((row) => row.textContent)).toEqual([
    "Dinner at RamiroYou paid, Sam's Share40.00",
    "Tram 28 ticketsSam paid, your Share6.00",
    "RepaymentYou repaid Sam10.00",
  ]);

  fireEvent.click(screen.getByRole("button", { name: "‹ Everyone" }));
  expect(await people()).toBeInTheDocument();
});

test("the Conductor's page says how to pay them", async () => {
  show();
  await openPerson(/Olivia/);
  expect(screen.getByRole("region", { name: "How to pay Olivia" })).toHaveTextContent("Venmo @olivia");
});

test("on someone else the Traveler owes, the page says they record it, and offers no Repayment to record", async () => {
  show();
  await openPerson(/Sam/);
  expect(screen.getByText("Sam records it when you pay them back.")).toBeInTheDocument();
  expect(screen.queryByRole("form", { name: /Record a Repayment/ })).not.toBeInTheDocument();
});

test("on someone who owes the Traveler, Record a Repayment comes filled in with what they owe", async () => {
  show();
  await openPerson(/Priya/);
  const form = screen.getByRole("form", { name: "Record a Repayment from Priya" });
  expect(within(form).getByLabelText("Amount")).toHaveValue("12.00");
});

test("recording the Repayment saves it from that person, then goes back to People afresh", async () => {
  const api = fakeApi();
  show(api);
  await openPerson(/Priya/);
  const form = screen.getByRole("form", { name: "Record a Repayment from Priya" });
  fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "5" } });
  fireEvent.change(within(form).getByLabelText("Date paid"), { target: { value: "2027-06-07" } });
  fireEvent.change(within(form).getByLabelText("Method"), { target: { value: "Venmo" } });
  api.records("europe").derived.lines = LINES.map((l) => (l.travelerId === "priya" ? { ...l, balance: -7_00 } : l));

  fireEvent.click(within(form).getByRole("button", { name: "Save Repayment" }));

  expect(await people()).toHaveTextContent("Priya owes you7.00");
  expect(api.records("europe").repayments[0]).toMatchObject({ travelerId: "priya", amount: 5_00, date: "2027-06-07", method: "Venmo", note: "" });
});

test("a Repayment the API refuses says why, and stays on the page", async () => {
  const api = fakeApi();
  show(api);
  await openPerson(/Priya/);
  api.fail("addRepayment", new Refused("Priya is deactivated"));
  fireEvent.click(screen.getByRole("button", { name: "Save Repayment" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Priya is deactivated");
  expect(screen.getByRole("form", { name: "Record a Repayment from Priya" })).toBeInTheDocument();
});

test("a Traveler who can't write (deactivated, or in a preview) is offered no Repayment to record", async () => {
  show(fakeApi(), { ...TRIP, viewer: { ...TRIP.viewer, canWrite: false } });
  const cards = within(await people()).getAllByRole("listitem");
  expect(within(cards[2]).queryByText("Record a Repayment")).not.toBeInTheDocument();
  await openPerson(/Priya/);
  expect(screen.queryByRole("form", { name: /Record a Repayment/ })).not.toBeInTheDocument();
});

test("nobody records a Repayment from someone deactivated, who is no longer on the roster", async () => {
  show(fakeApi(), { ...TRIP, roster: TRIP.roster.filter((t) => t.id !== "priya") });
  await openPerson(/Priya/);
  expect(screen.queryByRole("form", { name: /Record a Repayment/ })).not.toBeInTheDocument();
  expect(screen.getByText("Priya is deactivated, so no Repayment from them can be recorded for now.")).toBeInTheDocument();
});
