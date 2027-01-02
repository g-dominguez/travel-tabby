/** The API's Expense shapes (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy). */

export const CATEGORIES = ["Lodging", "Flights", "Trains", "Activities", "Food", "Other"] as const;

export type Share = { travelerId: string; name: string; amount: number };

export type Expense = {
  id: string;
  description: string;
  dateCharged: string;
  /** Whole cents in the Trip Currency: 1250 is 12.50. */
  total: number;
  category: string;
  bookingRef: string;
  /** Only the Conductor ever sees this. */
  privateNote: string;
  lastUpdated: string;
  shares: Share[];
  /** The Stop this Expense is for (its lodging), if any. An Expense links to one Stop or one Plan at most (ADR 0008). */
  stopId?: string;
  /** The Plan this Expense is for (a boat tour), if any. */
  planId?: string;
};

/** What a linked Stop or Plan shows of its Expense: the total, and the viewer's own Share if they have one.
 * The API sends it only to the Conductor and to Travelers with a Share in the Expense. */
export type LinkedPrice = { id: string; description: string; total: number; myShare?: number };

/** Who paid an Expense: its Payer (ADR 0012). */
export type PaidBy = { travelerId: string; name: string };

/** An Expense as a Traveler who isn't the Conductor sees it (ADR 0012). On one they paid: every Share and
 * the private note. On any other: only their own Share in `shares`, and no private note. */
export type TravelerExpense = Pick<Expense, "id" | "description" | "dateCharged" | "total" | "category" | "bookingRef" | "lastUpdated"> & {
  shares: Share[];
  paidBy: PaidBy;
  /** Their own Share, or 0 if they paid it and left themselves out. */
  myShare: number;
  /** Only on an Expense they paid. */
  privateNote?: string;
};

/** What a Traveler gets from GET .../expenses: their Expenses, and their own Shares added up per Category. */
export type MyExpenses = {
  expenses: TravelerExpense[];
  byCategory: { category: string; amount: number }[];
  /** In a preview: some of the Traveler's Expenses are left out, those the Conductor isn't part of (ADR 0012). */
  someHiddenInPreview?: boolean;
};

/** How an Expense is split into Shares: evenly among some Travelers, or the amount for each. */
export type SplitBy = { evenAmong: string[] } | { shares: { travelerId: string; amount: number }[] };

/** What the Conductor sends to add or edit an Expense: the details, and either an even split or the Shares. */
export type ExpenseRequest = Omit<Expense, "id" | "lastUpdated" | "shares"> & SplitBy;

/** What a Traveler who isn't the Conductor sends to add or edit an Expense they paid (ADR 0012):
 * no booking reference, and no link to a Stop or Plan. */
export type TravelerExpenseRequest = Omit<Expense, "id" | "lastUpdated" | "shares" | "bookingRef" | "stopId" | "planId"> & SplitBy;

/** What the form sends to work out an Expense's Shares without saving it: just the money side,
 * and on an edit which Expense, so a deactivated Traveler keeps a Share they already had. */
export type SplitRequest = { total: number; expenseId?: string } & SplitBy;

/** Whole cents written the way people read money: 124050 is "1,240.50". */
export function formatAmount(cents: number): string {
  const whole = Math.floor(cents / 100).toLocaleString("en-US");
  return `${whole}.${String(cents % 100).padStart(2, "0")}`;
}

/** What someone typed ("1,240.5", "$12", "0.99") in whole cents, or null if it isn't an amount. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[\s,$]/g, "");
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match) return null;
  // Work in text, not floats: 0.1 + 0.2 isn't 0.3 in floating point.
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** One value read from a Booking Confirmation: null when it wasn't found or failed a check (then flag says why). */
export type Found<T> = { value: T | null; source: string | null; flag: string | null };

/** What POST .../expenses/extract answers: values for the Add Expense form, for the Conductor to check.
 * The API's checks are in api/src/travel_tabby_api/extraction.py (ADR 0006). */
export type Draft = {
  description: Found<string>;
  dateCharged: Found<string>;
  /** Whole cents. */
  total: Found<number>;
  currency: Found<string>;
  category: Found<string>;
  bookingRef: Found<string>;
  partySize: Found<number>;
  /** About the paste as a whole, such as "This doesn't look like a booking confirmation". */
  flags: string[];
};

/** What GET .../drafts lists: an Expense Draft made from a forwarded Booking Confirmation (ADR 0007),
 * waiting for the Conductor to review it. Only the Conductor ever gets these. */
export type ExpenseDraft = {
  id: string;
  /** The forwarded email's subject: all there is to go on when nothing could be read from it. */
  subject: string;
  receivedAt: string;
  fields: Omit<Draft, "flags">;
  /** About the email as a whole, such as "Couldn't read this email". */
  flags: string[];
  /** An Expense, or another draft, with the same booking reference. A warning only. */
  duplicateOf: { kind: "expense" | "draft"; description: string } | null;
};

/** What the form sends to have a Booking Confirmation read: the pasted text, or on the demo a sample's name. */
export type ExtractRequest = { text: string } | { sample: string };

/** The demo's sample confirmations, by the names the API knows them by (api/.../samples/). */
export const SAMPLES = [
  { name: "lodging-hotel", label: "Hotel stay" },
  { name: "flight-three-passengers", label: "Flight for 3" },
  { name: "boat-tour-for-six", label: "Boat tour for 6" },
  { name: "foreign-currency-hotel", label: "Hotel paid in euros" },
] as const;
