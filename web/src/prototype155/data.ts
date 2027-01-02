/*
 * PROTOTYPE for #155, throwaway. Made-up money for Maya, a Traveler, on a Lisbon trip.
 * The figures are hand-written and don't have to add up: the question is the layout, not the maths.
 */

export const TRIP_ID = "lisbon";
export const ME = "maya";

export const ROSTER = [
  { id: "olivia", name: "Olivia" },
  { id: "maya", name: "Maya" },
  { id: "sam", name: "Sam" },
  { id: "priya", name: "Priya" },
  { id: "leo", name: "Leo" },
  { id: "ana", name: "Ana" },
];

export const CONDUCTOR = "olivia";
export const HOW_TO_PAY = "Venmo @olivia-t, or Zelle to olivia@example.com";

/** Positive: Maya owes them. Negative: they owe Maya. As the API's Line. */
export type Line = { travelerId: string; name: string; balance: number };

export const LINES: Line[] = [
  { travelerId: "olivia", name: "Olivia", balance: 8450 },
  { travelerId: "sam", name: "Sam", balance: 2800 },
  { travelerId: "priya", name: "Priya", balance: -1200 },
  { travelerId: "leo", name: "Leo", balance: -4550 },
  { travelerId: "ana", name: "Ana", balance: 0 },
];

/** An Expense as the new tab would show it: who paid, the total, my Share, and every Share when I paid. */
export type ProtoExpense = {
  id: string;
  description: string;
  date: string;
  category: string;
  total: number;
  payerId: string;
  payerName: string;
  myShare: number | null;
  /** Only on Expenses I paid. */
  shares?: { name: string; amount: number }[];
  privateNote?: string;
};

export const EXPENSES: ProtoExpense[] = [
  {
    id: "e1",
    description: "Dinner at Cervejaria Ramiro",
    date: "2027-06-04",
    category: "Food",
    total: 24000,
    payerId: "maya",
    payerName: "Maya",
    myShare: 6000,
    shares: [
      { name: "Maya", amount: 6000 },
      { name: "Sam", amount: 6000 },
      { name: "Priya", amount: 6000 },
      { name: "Leo", amount: 6000 },
    ],
    privateNote: "Leo had the extra prawns, fine.",
  },
  {
    id: "e2",
    description: "Tram 28 tickets",
    date: "2027-06-04",
    category: "Activities",
    total: 1800,
    payerId: "sam",
    payerName: "Sam",
    myShare: 600,
  },
  {
    id: "e3",
    description: "Sintra taxi",
    date: "2027-06-03",
    category: "Other",
    total: 5400,
    payerId: "maya",
    payerName: "Maya",
    myShare: 2700,
    shares: [
      { name: "Maya", amount: 2700 },
      { name: "Leo", amount: 2700 },
    ],
  },
  {
    id: "e4",
    description: "Pastéis de Belém",
    date: "2027-06-02",
    category: "Food",
    total: 1400,
    payerId: "priya",
    payerName: "Priya",
    myShare: 700,
  },
  {
    id: "e5",
    description: "Alfama apartment",
    date: "2027-03-15",
    category: "Lodging",
    total: 180000,
    payerId: "olivia",
    payerName: "Olivia",
    myShare: 30000,
  },
];

export const CATEGORIES = ["Lodging", "Flights", "Trains", "Activities", "Food", "Other"];

export function money(cents: number): string {
  return `$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function sentence(line: Line): string {
  if (line.balance > 0) return `You owe ${line.name} ${money(line.balance)}`;
  if (line.balance < 0) return `${line.name} owes you ${money(line.balance)}`;
  return `Settled up with ${line.name}`;
}

export function day(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Every button that would save. */
export function notSaved(what: string) {
  window.alert(`PROTOTYPE: would ${what}. Nothing is saved.`);
}
