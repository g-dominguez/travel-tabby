import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Expenses } from "./ExpenseList";
import type { Draft, Expense, ExpenseDraft, Share } from "./expenses";
import type { Plan } from "./plans";
import type { Stop } from "./stops";
import { memoryTripApi, NOW, tripFor } from "./test/memoryTripApi";
import { Refused } from "./tripApi";
import type { RosterTraveler, Trip } from "./trips";

type Traveler = Omit<RosterTraveler, "signIn">;

const OLIVIA = { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true };
const MAX = { id: "max", name: "Max", email: "max@example.com", isConductor: false, active: true };
const THEO = { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true };

function expense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: "e1",
    description: "Hotel in Lisbon",
    dateCharged: "2027-01-10",
    total: 100_00,
    category: "Lodging",
    bookingRef: "",
    privateNote: "",
    lastUpdated: "2027-01-10T12:00:00+00:00",
    shares: [
      { travelerId: "olivia", name: "Olivia", amount: 33_34 },
      { travelerId: "max", name: "Max", amount: 33_33 },
      { travelerId: "theo", name: "Theo", amount: 33_33 },
    ],
    ...overrides,
  };
}

/** What POST .../expenses/extract answers for a pasted Booking Confirmation: each value, the line it came from, any flag. */
const HARBOR_VIEW: Draft = {
  description: { value: "Harbor View Inn", source: "Harbor View Inn, 12 Example Quay, Port Imaginary", flag: null },
  dateCharged: { value: "2027-02-14", source: "Payment date: February 14, 2027", flag: null },
  total: { value: 1_234_50, source: "Total charged to Visa ending 4242: $1,234.50", flag: null },
  currency: { value: "USD", source: "Total charged to Visa ending 4242: $1,234.50", flag: null },
  category: { value: "Lodging", source: "Thanks for booking with Harbor View Inn!", flag: null },
  bookingRef: { value: "HV-48213", source: "Confirmation number: HV-48213", flag: null },
  partySize: { value: 3, source: "Guests: 3 adults", flag: null },
  flags: [],
};

/** What GET .../drafts lists for an Expense Draft made from a forwarded email (ADR 0007). */
const HARBOR_VIEW_DRAFT: ExpenseDraft = {
  id: "msg-1",
  subject: "Fwd: Your stay is confirmed",
  receivedAt: "2027-02-14T18:30:00.000Z",
  fields: (({ flags: _, ...fields }) => fields)(HARBOR_VIEW),
  flags: [],
  duplicateOf: null,
};

function draft(overrides: Partial<ExpenseDraft> = {}): ExpenseDraft {
  return { ...HARBOR_VIEW_DRAFT, ...overrides };
}

/** The Conductor of one Trip, its Expenses tab on its own, over the in-memory client (ADR 0013). */
function fakeApi({
  travelers = [OLIVIA, MAX, THEO] as Traveler[],
  expenses = [] as Expense[],
  drafts = [] as ExpenseDraft[],
  extracted = HARBOR_VIEW as Draft,
  split = [] as Share[],
  demo = false,
  stops = [] as Stop[],
  plans = [] as Plan[],
} = {}) {
  const trip: Trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "",
    roster: travelers.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name })),
    viewer: { isConductor: true, travelerId: "olivia", canWrite: true },
    travelers: travelers.map((t) => ({ ...t, signIn: "signedIn" as const })),
  };
  const api = memoryTripApi({ trips: [{ trip, expenses, drafts, stops, plans, derived: { extracted, split } }] });
  render(<Expenses api={tripFor(api, "europe")} trip={trip} demo={demo} onSignedOut={() => {}} onChanged={() => {}} />);
  return { api, stored: api.records("europe") };
}

/** Shares as the API names them: [travelerId, amount] pairs. */
function shares(...pairs: [string, number][]): Share[] {
  const names: Record<string, string> = { olivia: "Olivia", max: "Max", theo: "Theo" };
  return pairs.map(([travelerId, amount]) => ({ travelerId, name: names[travelerId], amount }));
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Each listed Expense's visible text, one string per Expense, across the Category groups. */
function listed() {
  return within(screen.getByRole("region", { name: "Expenses" }))
    .getAllByRole("listitem", { name: /.+/ })
    .map((li) => li.textContent);
}

afterEach(() => vi.unstubAllGlobals());

test("the Conductor adds an Expense split evenly among everyone in one step", async () => {
  // What the API would split 1,240.50 into.
  const { stored } = fakeApi({ split: shares(["olivia", 413_50], ["max", 413_50], ["theo", 413_50]) });
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));

  fill("Description", "Hotel in Lisbon");
  fill("Date charged", "2027-01-10");
  fill("Total", "1,240.50");
  fill("Category", "Lodging");
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  expect(await screen.findByRole("listitem", { name: "Hotel in Lisbon" })).toBeInTheDocument();
  expect(stored.expenses).toEqual([
    expect.objectContaining({
      description: "Hotel in Lisbon",
      dateCharged: "2027-01-10",
      total: 1_240_50,
      category: "Lodging",
      bookingRef: "",
      privateNote: "",
      evenAmong: ["olivia", "max", "theo"],
    }),
  ]);
  expect(listed()).toEqual([expect.stringContaining("Olivia413.50")]);
});

/** Open the add form and fill in a 250.00 Expense's details. */
async function startAdding() {
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));
  fill("Description", "Flights");
  fill("Date charged", "2027-01-12");
  fill("Total", "250");
  fill("Category", "Flights");
}

/** What the form asked the API to split, to show what each Traveler will owe. */
const splits = (api: ReturnType<typeof fakeApi>["api"]) => api.calls.filter((c) => c.name === "splitExpense").map((c) => c.args[0]);

/** What the API splits 250.00 into, evenly among all three. */
const AMONG_THREE = shares(["olivia", 83_34], ["max", 83_33], ["theo", 83_33]);

test("before saving, the Conductor sees what each Traveler will owe, asked once typing pauses", async () => {
  const { api } = fakeApi({ split: AMONG_THREE });
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));

  fill("Total", "2");
  fill("Total", "25");
  fill("Total", "250");

  expect(await screen.findByText("You 83.34 · Max 83.33 · Theo 83.33")).toBeInTheDocument();
  expect(splits(api)).toEqual([{ total: 250_00, evenAmong: ["olivia", "max", "theo"] }]);
});

test("what each Traveler will owe follows the ticks and custom amounts, but not amounts that don't add up", async () => {
  const { api, stored } = fakeApi({ split: AMONG_THREE });
  await startAdding();
  await screen.findByText("You 83.34 · Max 83.33 · Theo 83.33");

  // Each step seeds what the API would answer for it.
  stored.derived.split = shares(["olivia", 125_00], ["theo", 125_00]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Max" }));
  expect(await screen.findByText("You 125.00 · Theo 125.00")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("checkbox", { name: "Custom amounts" }));
  fill("Amount for Olivia", "40");
  fill("Amount for Theo", "200");
  expect(screen.getByText("These add up to 240.00, but the total is 250.00.")).toBeInTheDocument();
  await act(() => new Promise((resolve) => setTimeout(resolve, 600))); // longer than the form's pause
  expect(screen.queryByText(/^You /)).not.toBeInTheDocument();
  expect(splits(api).some((split: any) => split.shares?.[0].amount === 40_00)).toBe(false);

  stored.derived.split = shares(["olivia", 50_00], ["theo", 200_00]);
  fill("Amount for Olivia", "50");
  expect(await screen.findByText("You 50.00 · Theo 200.00")).toBeInTheDocument();
  expect(splits(api).at(-1)).toEqual({
    total: 250_00,
    shares: [
      { travelerId: "olivia", amount: 50_00 },
      { travelerId: "theo", amount: 200_00 },
    ],
  });
});

test("unticking a Traveler splits evenly among the rest", async () => {
  const { stored } = fakeApi();
  await startAdding();

  fireEvent.click(screen.getByRole("checkbox", { name: "Max" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  await screen.findByRole("listitem", { name: "Flights" });
  expect(stored.expenses[0].evenAmong).toEqual(["olivia", "theo"]);
});

test("custom amounts that don't add up are explained and not sent; once they do, they're sent", async () => {
  const { stored } = fakeApi();
  await startAdding();
  fireEvent.click(screen.getByRole("checkbox", { name: "Max" }));

  fireEvent.click(screen.getByRole("checkbox", { name: "Custom amounts" }));
  fill("Amount for Olivia", "40");
  fill("Amount for Theo", "200");

  expect(screen.queryByLabelText("Amount for Max")).not.toBeInTheDocument();
  expect(screen.getByText("These add up to 240.00, but the total is 250.00.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("These add up to 240.00, but the total is 250.00.");
  expect(stored.expenses).toEqual([]);

  fill("Amount for Olivia", "50");
  expect(screen.queryByText(/These add up to/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  await screen.findByRole("listitem", { name: "Flights" });
  // Saved with the Shares sent, each named by the Trip's roster.
  expect(stored.expenses[0].shares).toEqual(shares(["olivia", 50_00], ["theo", 200_00]));
  expect(stored.expenses[0]).not.toHaveProperty("evenAmong");
});

test("the API's reason is shown when an Expense can't be saved", async () => {
  const { api } = fakeApi();
  await startAdding();
  fill("Total", "0");
  api.fail("addExpense", new Refused("total must be a positive whole number of cents"));

  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("total must be a positive whole number of cents");
});

test("the Conductor's list shows every Share, the booking reference, the private note and when it was last updated", async () => {
  fakeApi({
    travelers: [OLIVIA, { ...MAX, active: false }, THEO],
    expenses: [expense({ bookingRef: "https://example.com/b/123", privateNote: "Travel card", lastUpdated: "2027-01-11T09:00:00+00:00" })],
  });

  const row = await screen.findByRole("listitem", { name: "Hotel in Lisbon" });

  const shares = within(row).getByRole("list", { name: "Shares of Hotel in Lisbon" });
  expect(within(shares).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Olivia33.34",
    "Max (deactivated)33.33",
    "Theo33.33",
  ]);
  expect(within(row).getByRole("link", { name: "https://example.com/b/123" })).toHaveAttribute("href", "https://example.com/b/123");
  expect(within(row).getByText("Private note: Travel card")).toBeInTheDocument();
  expect(within(row).getByText(/Updated Jan 11, 2027/)).toBeInTheDocument();
  expect(within(row).getByText(/Lodging · charged Jan 10, 2027/)).toBeInTheDocument();
});

test("a booking reference that isn't a web address is shown as text, not a link", async () => {
  fakeApi({ expenses: [expense({ bookingRef: "Conf. ABC123" })] });

  const row = await screen.findByRole("listitem", { name: "Hotel in Lisbon" });

  expect(within(row).getByText("Conf. ABC123")).toBeInTheDocument();
  expect(within(row).queryByRole("link")).not.toBeInTheDocument();
});

test("when editing, the form asks about the Shares for that Expense", async () => {
  const { api } = fakeApi({ expenses: [expense()], split: shares(["olivia", 30_00], ["max", 30_00], ["theo", 30_00]) });
  fireEvent.click(await screen.findByRole("button", { name: "Edit Hotel in Lisbon" }));

  fireEvent.click(screen.getByRole("checkbox", { name: "Custom amounts" }));
  fill("Total", "90");

  expect(await screen.findByText("You 30.00 · Max 30.00 · Theo 30.00")).toBeInTheDocument();
  expect(splits(api).at(-1)).toEqual({ total: 90_00, evenAmong: ["olivia", "max", "theo"], expenseId: "e1" });
});

test("the Conductor edits an Expense, starting from its saved Shares", async () => {
  const { stored } = fakeApi({ expenses: [expense({ privateNote: "Travel card" })] });
  fireEvent.click(await screen.findByRole("button", { name: "Edit Hotel in Lisbon" }));

  expect(screen.getByLabelText("Description")).toHaveValue("Hotel in Lisbon");
  expect(screen.getByLabelText("Total")).toHaveValue("100.00");
  expect(screen.getByLabelText("Private note (only you see this)")).toHaveValue("Travel card");
  expect(screen.getByRole("checkbox", { name: "Custom amounts" })).toBeChecked();
  expect(screen.getByLabelText("Amount for Olivia")).toHaveValue("33.34");
  fill("Description", "Hotel in Porto");
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  // Shown as the API answered it, stamped with when it was saved.
  expect(await screen.findByRole("listitem", { name: "Hotel in Porto" })).toHaveTextContent("Updated Jan 1, 2027");
  expect(stored.expenses).toEqual([
    {
      id: "e1",
      lastUpdated: NOW,
      description: "Hotel in Porto",
      dateCharged: "2027-01-10",
      total: 100_00,
      category: "Lodging",
      bookingRef: "",
      privateNote: "Travel card",
      shares: shares(["olivia", 33_34], ["max", 33_33], ["theo", 33_33]),
    },
  ]);
});

test("a deactivated Traveler appears only when editing an Expense they already have a Share in", async () => {
  const sharedWithMax = expense();
  const withoutMax = expense({ id: "e2", description: "Train", shares: [{ travelerId: "olivia", name: "Olivia", amount: 100_00 }] });
  fakeApi({ travelers: [OLIVIA, { ...MAX, active: false }, THEO], expenses: [sharedWithMax, withoutMax] });

  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));
  expect(screen.queryByRole("checkbox", { name: /Max/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  fireEvent.click(screen.getByRole("button", { name: "Edit Train" }));
  expect(screen.queryByRole("checkbox", { name: /Max/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  fireEvent.click(screen.getByRole("button", { name: "Edit Hotel in Lisbon" }));
  expect(screen.getByRole("checkbox", { name: "Max (deactivated)" })).toBeChecked();
});

test("the Conductor deletes an Expense after confirming", async () => {
  const { stored } = fakeApi({ expenses: [expense(), expense({ id: "e2", description: "Train" })] });
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);

  fireEvent.click(await screen.findByRole("button", { name: "Delete Hotel in Lisbon" }));
  expect(stored.expenses.map((e) => e.id)).toEqual(["e1", "e2"]);

  fireEvent.click(screen.getByRole("button", { name: "Delete Hotel in Lisbon" }));

  await waitFor(() => expect(screen.queryByRole("listitem", { name: "Hotel in Lisbon" })).not.toBeInTheDocument());
  expect(confirm).toHaveBeenCalledWith("Delete Hotel in Lisbon? Its Shares go too.");
  expect(stored.expenses.map((e) => e.id)).toEqual(["e2"]);
  expect(screen.getByRole("listitem", { name: "Train" })).toBeInTheDocument();
});

/** Open the add form, paste a Booking Confirmation and have it read. */
async function fillFromConfirmation(text = "Your stay is confirmed! Harbor View Inn...") {
  fireEvent.click(screen.getByRole("button", { name: "Fill from confirmation" }));
  fill("Paste the confirmation email", text);
  fireEvent.click(screen.getByRole("button", { name: "Read confirmation" }));
}

/** What the form asked the API to read. */
const extracts = (api: ReturnType<typeof fakeApi>["api"]) => api.calls.filter((c) => c.name === "extractExpense").map((c) => c.args[0]);

/** What the form shows under one field (and a screen reader reads with it): flags, hints, the line the value came from. */
function notesFor(fieldLabel: string) {
  const id = screen.getByLabelText(fieldLabel).getAttribute("aria-describedby")!;
  return document.getElementById(id)?.textContent;
}

test("outside the demo there are no sample confirmations", async () => {
  fakeApi();
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));
  fireEvent.click(screen.getByRole("button", { name: "Fill from confirmation" }));

  expect(screen.getByLabelText("Paste the confirmation email")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Hotel stay" })).not.toBeInTheDocument();
});

test("pasting a Booking Confirmation fills in the form, showing the line each value came from, and saves nothing", async () => {
  const { api, stored } = fakeApi();
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));

  await fillFromConfirmation("Your stay is confirmed! Harbor View Inn...");

  expect(await screen.findByLabelText("Description")).toHaveValue("Harbor View Inn");
  expect(screen.getByLabelText("Date charged")).toHaveValue("2027-02-14");
  expect(screen.getByLabelText("Total")).toHaveValue("1,234.50");
  expect(screen.getByLabelText("Category")).toHaveValue("Lodging");
  expect(screen.getByLabelText("Booking link or reference")).toHaveValue("HV-48213");
  expect(notesFor("Total")).toContain("From the confirmation: “Total charged to Visa ending 4242: $1,234.50”");
  expect(extracts(api)).toEqual([{ text: "Your stay is confirmed! Harbor View Inn..." }]);
  expect(stored.expenses).toEqual([]);
});

test("only empty fields are filled: where the confirmation disagrees with what's typed, it says so and keeps the typed value", async () => {
  fakeApi();
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));
  fill("Description", "Harbor hotel");
  fill("Total", "1,200");
  fill("Category", "Other");

  await fillFromConfirmation();

  expect(await screen.findByLabelText("Booking link or reference")).toHaveValue("HV-48213");
  expect(screen.getByLabelText("Date charged")).toHaveValue("2027-02-14");
  expect(screen.getByLabelText("Description")).toHaveValue("Harbor hotel");
  expect(notesFor("Description")).toContain("Confirmation says: Harbor View Inn");
  expect(screen.getByLabelText("Total")).toHaveValue("1,200");
  expect(notesFor("Total")).toContain("Confirmation says: 1,234.50");
  expect(screen.getByLabelText("Category")).toHaveValue("Other");
  expect(notesFor("Category")).toContain("Confirmation says: Lodging");
  expect(notesFor("Booking link or reference")).not.toContain("Confirmation says");
});

test("each flag shows next to its field, and one about the whole paste above them", async () => {
  fakeApi({
    extracted: {
      ...HARBOR_VIEW,
      dateCharged: { value: null, source: null, flag: "Not found in the confirmation" },
      total: { value: 450_00, source: "Total price: EUR 450.00", flag: "This total is in EUR, not USD" },
      currency: { value: "EUR", source: "Total price: EUR 450.00", flag: "Not the Trip Currency (USD). Nothing is converted" },
      flags: ["Couldn't read this confirmation"],
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));

  await fillFromConfirmation();

  expect(await screen.findByText("Couldn't read this confirmation")).toBeInTheDocument();
  expect(screen.getByLabelText("Date charged")).toHaveValue("");
  expect(notesFor("Date charged")).toContain("Not found in the confirmation");
  expect(notesFor("Total")).toContain("This total is in EUR, not USD");
  expect(notesFor("Total")).toContain("Not the Trip Currency (USD). Nothing is converted");
});

test("a party size that differs from the number ticked warns, but never changes the ticks or blocks Save", async () => {
  const { stored } = fakeApi(); // the confirmation says 3 guests
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));
  await fillFromConfirmation();
  await screen.findByDisplayValue("Harbor View Inn");
  expect(screen.queryByText(/Confirmation says 3 people/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("checkbox", { name: "Max" }));

  expect(screen.getByText("Confirmation says 3 people, 2 ticked")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Max" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));
  expect(await screen.findByRole("listitem", { name: "Harbor View Inn" })).toBeInTheDocument();
  expect(stored.expenses[0].evenAmong).toEqual(["olivia", "theo"]);
});

test("the demo offers sample confirmations as well as the text box", async () => {
  const { api } = fakeApi({ demo: true });
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));
  fireEvent.click(screen.getByRole("button", { name: "Fill from confirmation" }));

  expect(screen.getByLabelText("Paste the confirmation email")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Boat tour for 6" }));

  expect(await screen.findByDisplayValue("Harbor View Inn")).toBeInTheDocument();
  expect(extracts(api)).toEqual([{ sample: "boat-tour-for-six" }]);
});

test("when the day's limit is reached the form says so, and can still be filled in by hand", async () => {
  const { api } = fakeApi();
  api.fail("extractExpense", new Refused("Daily limit reached, try tomorrow"));
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));

  await fillFromConfirmation();

  expect(await screen.findByText("Daily limit reached, try tomorrow")).toBeInTheDocument();
  fill("Description", "Harbor View Inn");
  expect(screen.getByLabelText("Description")).toHaveValue("Harbor View Inn");
});

test("editing an Expense doesn't offer to fill it from a confirmation", async () => {
  fakeApi({ expenses: [expense()] });
  fireEvent.click(await screen.findByRole("button", { name: "Edit Hotel in Lisbon" }));

  expect(screen.getByLabelText("Description")).toHaveValue("Hotel in Lisbon");
  expect(screen.queryByRole("button", { name: "Fill from confirmation" })).not.toBeInTheDocument();
});

test("the Conductor sees how many drafts there are, and opens one in the Add Expense form with nobody ticked", async () => {
  const flights = { ...HARBOR_VIEW_DRAFT.fields, description: { value: "Flights to Lisbon", source: "Flights to Lisbon", flag: null } };
  fakeApi({ drafts: [draft(), draft({ id: "msg-2", subject: "Fwd: Flights", fields: flights })] });

  fireEvent.click(await screen.findByRole("button", { name: "2 drafts to review" }));
  fireEvent.click(screen.getByRole("button", { name: "Review Harbor View Inn" }));

  expect(screen.getByLabelText("Description")).toHaveValue("Harbor View Inn");
  expect(screen.getByLabelText("Date charged")).toHaveValue("2027-02-14");
  expect(screen.getByLabelText("Total")).toHaveValue("1,234.50");
  expect(screen.getByLabelText("Category")).toHaveValue("Lodging");
  expect(screen.getByLabelText("Booking link or reference")).toHaveValue("HV-48213");
  expect(notesFor("Total")).toContain("From the confirmation: “Total charged to Visa ending 4242: $1,234.50”");
  for (const name of ["Olivia", "Max", "Theo"]) expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
  expect(screen.getByText("Confirmation says 3 people, 0 ticked")).toBeInTheDocument();
});

test("with no drafts there's nothing to review", async () => {
  fakeApi({ expenses: [expense()] });

  await screen.findByRole("listitem", { name: "Hotel in Lisbon" });
  expect(screen.queryByRole("button", { name: /to review/ })).not.toBeInTheDocument();
});

/** Open the drafts list and one draft in it. */
async function review(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: /to review$/ }));
  fireEvent.click(screen.getByRole("button", { name: `Review ${name}` }));
}

test("Tick everyone ticks every active Traveler, and Save makes the Expense and removes the draft", async () => {
  const ADA = { id: "ada", name: "Ada", email: "ada@example.com", isConductor: false, active: false };
  const { stored } = fakeApi({ travelers: [OLIVIA, MAX, THEO, ADA], drafts: [draft()] });
  await review("Harbor View Inn");

  fireEvent.click(screen.getByRole("button", { name: "Tick everyone" }));
  for (const name of ["Olivia", "Max", "Theo"]) expect(screen.getByRole("checkbox", { name })).toBeChecked();
  expect(screen.queryByRole("checkbox", { name: /Ada/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  expect(await screen.findByRole("listitem", { name: "Harbor View Inn" })).toBeInTheDocument();
  // Saved from the draft, which is gone with it: an Expense added on its own would leave the draft there.
  expect(stored.drafts).toEqual([]);
  expect(stored.expenses).toEqual([
    expect.objectContaining({
      description: "Harbor View Inn",
      dateCharged: "2027-02-14",
      total: 1_234_50,
      category: "Lodging",
      bookingRef: "HV-48213",
      privateNote: "",
      evenAmong: ["olivia", "max", "theo"],
    }),
  ]);
  expect(screen.queryByRole("button", { name: /to review/ })).not.toBeInTheDocument();
});

test("Discard deletes the draft after confirming, and makes no Expense", async () => {
  const flights = { ...HARBOR_VIEW_DRAFT.fields, description: { value: "Flights to Lisbon", source: "Flights to Lisbon", flag: null } };
  const { stored } = fakeApi({ drafts: [draft(), draft({ id: "msg-2", fields: flights })] });
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  await review("Harbor View Inn");

  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  expect(stored.drafts.map((d) => d.id)).toEqual(["msg-1", "msg-2"]);
  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));

  expect(await screen.findByRole("button", { name: "1 draft to review" })).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledWith("Discard this draft? No Expense is made from it.");
  expect(stored.drafts.map((d) => d.id)).toEqual(["msg-2"]);
  expect(stored.expenses).toEqual([]);
});

const BLANK_FIELDS = Object.fromEntries(
  Object.keys(HARBOR_VIEW_DRAFT.fields).map((key) => [key, { value: null, source: null, flag: null }]),
) as unknown as ExpenseDraft["fields"];

test("a draft that couldn't be read opens blank, saying so, with the email's subject as a hint", async () => {
  fakeApi({ drafts: [draft({ subject: "Fwd: Your tickets", fields: BLANK_FIELDS, flags: ["Couldn't read this email"] })] });

  await review("Fwd: Your tickets");

  expect(screen.getByText("Couldn't read this email")).toBeInTheDocument();
  expect(screen.getByText("Forwarded email: “Fwd: Your tickets”")).toBeInTheDocument();
  expect(screen.getByLabelText("Description")).toHaveValue("");
  expect(screen.getByLabelText("Total")).toHaveValue("");
  expect(screen.getByLabelText("Date charged")).toHaveValue("");
});

test("a draft with a booking reference already on the Trip warns, but still saves", async () => {
  const { stored } = fakeApi({
    drafts: [draft({ duplicateOf: { kind: "expense", description: "Harbor View deposit" } })],
  });
  await review("Harbor View Inn");

  expect(screen.getByText("Looks like Expense ‘Harbor View deposit’ (same booking reference)")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Tick everyone" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  expect(await screen.findByRole("listitem", { name: "Harbor View Inn" })).toBeInTheDocument();
  expect(stored.drafts).toEqual([]);
  expect(stored.expenses).toHaveLength(1);
});

test("a draft matching another draft says which one", async () => {
  fakeApi({ drafts: [draft({ duplicateOf: { kind: "draft", description: "Fwd: Balance due" } })] });
  await review("Harbor View Inn");

  expect(screen.getByText("Looks like the draft ‘Fwd: Balance due’ (same booking reference)")).toBeInTheDocument();
});

test("saving a draft that's already gone says so, instead of asking to try again", async () => {
  const { stored } = fakeApi({ drafts: [draft()] });
  await review("Harbor View Inn");
  stored.drafts.splice(0); // saved or discarded meanwhile, say in another tab

  fireEvent.click(screen.getByRole("button", { name: "Tick everyone" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  expect(
    await screen.findByText("This draft is gone: it was already saved or discarded, or it expired. Reload to see the Expenses."),
  ).toBeInTheDocument();
});

const LISBON = { id: "lisbon", name: "Lisbon", arrivalDate: "2027-06-01", departureDate: "2027-06-05", groupDetails: {} };
const PORTO = { id: "porto", name: "Porto", arrivalDate: "2027-06-05", departureDate: "2027-06-09", groupDetails: {} };
const BOAT_TOUR = { id: "boat", title: "Boat tour", date: "2027-06-03", travel: false };

test("the Conductor links a new Expense to a Stop, and Stops or Plans that already have an Expense can't be picked", async () => {
  const { stored } = fakeApi({ stops: [LISBON, PORTO], plans: [BOAT_TOUR], expenses: [expense({ id: "apartment", description: "Porto apartment", stopId: "porto" })] });
  fireEvent.click(await screen.findByRole("button", { name: "Add an Expense" }));

  const picker = await screen.findByLabelText("For a Stop or Plan (optional)");
  expect(within(picker).getByRole("option", { name: "Porto (has an Expense)" })).toBeDisabled();
  expect(within(picker).getByRole("option", { name: "Boat tour, Thu, Jun 3" })).toBeEnabled();
  fill("Description", "Lisbon hotel");
  fill("Date charged", "2027-01-10");
  fill("Total", "300");
  fill("For a Stop or Plan (optional)", "stop:lisbon");
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  await screen.findByRole("listitem", { name: "Lisbon hotel" });
  const added = stored.expenses.find((e) => e.description === "Lisbon hotel");
  expect(added).toMatchObject({ stopId: "lisbon" });
  expect(added).not.toHaveProperty("planId");
});

test("editing an Expense starts from its link, and None takes the link off", async () => {
  const { stored } = fakeApi({ stops: [LISBON], plans: [BOAT_TOUR], expenses: [expense({ id: "tour", description: "Boat tour", planId: "boat" })] });
  fireEvent.click(await screen.findByRole("button", { name: "Edit Boat tour" }));

  expect(await screen.findByLabelText("For a Stop or Plan (optional)")).toHaveValue("plan:boat");
  fill("For a Stop or Plan (optional)", "");
  fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

  await waitFor(() => expect(stored.expenses[0].lastUpdated).toBe(NOW));
  expect(stored.expenses[0]).not.toHaveProperty("stopId");
  expect(stored.expenses[0]).not.toHaveProperty("planId");
});
