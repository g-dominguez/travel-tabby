import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { MyExpenses, TravelerExpense } from "./expenses";
import { memoryTripApi, type StoredExpense, tripFor } from "./test/memoryTripApi";
import { Refused } from "./tripApi";
import { TravelerMoney } from "./TravelerMoney";
import type { Trip } from "./trips";

/** Theo, a Traveler, logs what he paid (ADR 0012). */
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
  ],
  viewer: { isConductor: false, travelerId: "theo", canWrite: true },
};

/** A dinner Theo paid, split three ways by custom amounts. */
const DINNER: TravelerExpense = {
  id: "dinner",
  description: "Dinner at Ramiro",
  dateCharged: "2027-06-04",
  category: "Food",
  total: 90_00,
  bookingRef: "",
  lastUpdated: "2027-06-04T22:00:00+00:00",
  paidBy: { travelerId: "theo", name: "Theo" },
  myShare: 30_00,
  shares: [
    { travelerId: "olivia", name: "Olivia", amount: 20_00 },
    { travelerId: "theo", name: "Theo", amount: 30_00 },
    { travelerId: "sam", name: "Sam", amount: 40_00 },
  ],
  privateNote: "Sam had the lobster",
};

/** Tram tickets Sam paid. */
const TRAM: TravelerExpense = {
  ...DINNER,
  id: "tram",
  description: "Tram tickets",
  category: "Activities",
  total: 9_00,
  paidBy: { travelerId: "sam", name: "Sam" },
  myShare: 3_00,
  shares: [{ travelerId: "theo", name: "Theo", amount: 3_00 }],
  privateNote: undefined,
};

const MINE: MyExpenses = { expenses: [DINNER, TRAM], byCategory: [] };

function fakeApi() {
  return memoryTripApi({
    me: { email: "theo@example.com", isConductor: false },
    trips: [
      {
        trip: TRIP,
        // The fake edits and deletes what it holds: Theo's dinner, as stored.
        expenses: [{ ...DINNER, privateNote: DINNER.privateNote ?? "" } as StoredExpense],
        derived: {
          lines: [{ travelerId: "sam", name: "Sam", balance: -40_00 }],
          myExpenses: MINE,
          split: [
            { travelerId: "olivia", name: "Olivia", amount: 20_00 },
            { travelerId: "theo", name: "Theo", amount: 20_00 },
            { travelerId: "sam", name: "Sam", amount: 20_00 },
          ],
        },
      },
    ],
  });
}

function show(api = fakeApi(), trip: Trip = TRIP) {
  render(<TravelerMoney api={tripFor(api, "europe")} trip={trip} onSignedOut={() => {}} />);
}

afterEach(() => vi.restoreAllMocks());

function type(name: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
}

function next() {
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
}

async function startAdding() {
  fireEvent.click(await screen.findByRole("button", { name: "+ Add an Expense you paid" }));
  return screen.getByRole("form", { name: "Add an Expense you paid" });
}

test("a Traveler adds an Expense they paid in three steps, split evenly among everyone by default", async () => {
  const api = fakeApi();
  show(api);
  const form = await startAdding();

  expect(within(form).getByText("Step 1 of 3")).toBeInTheDocument();
  type("How much did you pay?", "60");
  type("What was it for?", "Pastéis de Belém");
  fireEvent.click(within(form).getByRole("radio", { name: "Food" }));
  next();

  expect(within(form).getByText("Step 2 of 3")).toBeInTheDocument();
  const who = within(form).getByRole("group", { name: "Who it's for" });
  const people = within(who).getAllByRole("checkbox").filter((box) => box.closest("label")?.textContent !== "Custom amounts");
  expect(people.map((box) => [box.closest("label")?.textContent, (box as HTMLInputElement).checked])).toEqual([
    ["Olivia", true],
    ["You", true],
    ["Sam", true],
  ]);
  // What each would owe is the API's answer, shown once typing pauses.
  expect(await within(form).findByText("Olivia 20.00 · You 20.00 · Sam 20.00")).toBeInTheDocument();
  next();

  expect(within(form).getByText("Step 3 of 3")).toBeInTheDocument();
  type("Date paid", "2027-06-05");
  type(/Private note/, "Two boxes");
  fireEvent.click(within(form).getByRole("button", { name: "Save Expense" }));

  expect(await screen.findByRole("list", { name: "People" })).toBeInTheDocument();
  expect(api.records("europe").expenses[0]).toMatchObject({
    description: "Pastéis de Belém",
    total: 60_00,
    category: "Food",
    dateCharged: "2027-06-05",
    privateNote: "Two boxes",
    evenAmong: ["olivia", "theo", "sam"],
  });
});

test("the first step needs an amount and what it was for before going on", async () => {
  show();
  const form = await startAdding();

  next();
  expect(within(form).getByRole("alert")).toHaveTextContent("Amount must be an amount like 12.50");
  type("How much did you pay?", "12.50");
  next();
  expect(within(form).getByRole("alert")).toHaveTextContent("Say what it was for");
  expect(within(form).getByText("Step 1 of 3")).toBeInTheDocument();
});

test("the Payer can leave themselves out, but someone has to be in it", async () => {
  const api = fakeApi();
  show(api);
  const form = await startAdding();
  type("How much did you pay?", "30");
  type("What was it for?", "Sam's museum ticket");
  next();

  for (const name of ["Olivia", "You", "Sam"]) fireEvent.click(within(form).getByRole("checkbox", { name }));
  next();
  expect(within(form).getByRole("alert")).toHaveTextContent("Tick who it's for");

  fireEvent.click(within(form).getByRole("checkbox", { name: "Sam" }));
  next();
  fireEvent.click(within(form).getByRole("button", { name: "Save Expense" }));
  await screen.findByRole("list", { name: "People" });
  expect(api.records("europe").expenses[0]).toMatchObject({ evenAmong: ["sam"] });
});

test("custom amounts must add up to the total, and are sent as each person's Share", async () => {
  const api = fakeApi();
  show(api);
  const form = await startAdding();
  type("How much did you pay?", "50");
  type("What was it for?", "Wine");
  next();
  fireEvent.click(within(form).getByRole("checkbox", { name: "Olivia" }));
  fireEvent.click(within(form).getByRole("checkbox", { name: "Custom amounts" }));
  type("Amount for You", "20");
  type("Amount for Sam", "20");

  expect(within(form).getByRole("alert")).toHaveTextContent("These add up to 40.00, but the total is 50.00.");
  next();
  expect(within(form).getByText("Step 2 of 3")).toBeInTheDocument();

  type("Amount for Sam", "30");
  next();
  fireEvent.click(within(form).getByRole("button", { name: "Save Expense" }));
  await screen.findByRole("list", { name: "People" });
  expect(api.records("europe").expenses[0]).toMatchObject({
    total: 50_00,
    shares: [
      { travelerId: "theo", amount: 20_00 },
      { travelerId: "sam", amount: 30_00 },
    ],
  });
});

test("Back keeps what was typed, and Cancel on the first step leaves without saving", async () => {
  const api = fakeApi();
  show(api);
  const form = await startAdding();
  type("How much did you pay?", "8");
  type("What was it for?", "Coffee");
  next();
  fireEvent.click(within(form).getByRole("button", { name: "‹ Back" }));
  expect(screen.getByLabelText("How much did you pay?")).toHaveValue("8");
  expect(screen.getByLabelText("What was it for?")).toHaveValue("Coffee");

  fireEvent.click(within(form).getByRole("button", { name: "‹ Cancel" }));
  expect(await screen.findByRole("list", { name: "People" })).toBeInTheDocument();
  expect(api.records("europe").expenses).toHaveLength(1);
});

test("a refused save says why and keeps the form", async () => {
  const api = fakeApi();
  show(api);
  const form = await startAdding();
  type("How much did you pay?", "8");
  type("What was it for?", "Coffee");
  next();
  next();
  api.fail("addExpense", new Refused("you can't log an Expense once deactivated"));
  fireEvent.click(within(form).getByRole("button", { name: "Save Expense" }));
  expect(await within(form).findByRole("alert")).toHaveTextContent("you can't log an Expense once deactivated");
});

async function openExpensesView() {
  fireEvent.click(await screen.findByRole("tab", { name: "Expenses" }));
  return screen.findByRole("listitem", { name: "Dinner at Ramiro" });
}

test("only an Expense the Traveler paid can be edited or deleted", async () => {
  show();
  const dinner = await openExpensesView();
  expect(within(dinner).getByRole("button", { name: "Edit" })).toBeInTheDocument();
  expect(within(dinner).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  const tram = screen.getByRole("listitem", { name: "Tram tickets" });
  expect(within(tram).queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
});

test("editing opens the form filled in, with the saved Shares as custom amounts, and saves every field again", async () => {
  const api = fakeApi();
  show(api);
  const dinner = await openExpensesView();
  fireEvent.click(within(dinner).getByRole("button", { name: "Edit" }));

  const form = screen.getByRole("form", { name: "Edit Expense" });
  expect(screen.getByLabelText("How much did you pay?")).toHaveValue("90.00");
  expect(screen.getByLabelText("What was it for?")).toHaveValue("Dinner at Ramiro");
  expect(within(form).getByRole("radio", { name: "Food" })).toBeChecked();
  type("What was it for?", "Dinner at Cervejaria Ramiro");
  next();
  expect(within(form).getByRole("checkbox", { name: "Custom amounts" })).toBeChecked();
  expect(screen.getByLabelText("Amount for Sam")).toHaveValue("40.00");
  next();
  expect(screen.getByLabelText(/Private note/)).toHaveValue("Sam had the lobster");
  fireEvent.click(within(form).getByRole("button", { name: "Save Expense" }));

  await screen.findByRole("tab", { name: "People" });
  expect(api.records("europe").expenses[0]).toMatchObject({
    id: "dinner",
    description: "Dinner at Cervejaria Ramiro",
    total: 90_00,
    dateCharged: "2027-06-04",
    privateNote: "Sam had the lobster",
    shares: [
      { travelerId: "olivia", amount: 20_00 },
      { travelerId: "theo", amount: 30_00 },
      { travelerId: "sam", amount: 40_00 },
    ],
  });
});

test("deleting asks first, then deletes the Expense", async () => {
  const api = fakeApi();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  show(api);
  const dinner = await openExpensesView();
  fireEvent.click(within(dinner).getByRole("button", { name: "Delete" }));

  expect(confirm).toHaveBeenCalledWith("Delete “Dinner at Ramiro”? Everyone's Share in it goes too.");
  await vi.waitFor(() => expect(api.records("europe").expenses).toHaveLength(0));
});

test("saying no to the delete keeps the Expense", async () => {
  const api = fakeApi();
  vi.spyOn(window, "confirm").mockReturnValue(false);
  show(api);
  fireEvent.click(within(await openExpensesView()).getByRole("button", { name: "Delete" }));
  expect(api.calls.map((c) => c.name)).not.toContain("deleteExpense");
});

test("a Traveler who can't write (deactivated, or in a preview) can't add, edit or delete", async () => {
  show(fakeApi(), { ...TRIP, viewer: { ...TRIP.viewer, canWrite: false } });
  await screen.findByRole("list", { name: "People" });
  expect(screen.queryByRole("button", { name: /Add an Expense/ })).not.toBeInTheDocument();
  const dinner = await openExpensesView();
  expect(within(dinner).queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
});
