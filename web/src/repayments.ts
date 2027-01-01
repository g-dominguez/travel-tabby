/** The API's Repayment and Balance shapes (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy). */

/** A Repayment as the Traveler it was from sees it. */
export type Repayment = {
  id: string;
  /** Whole cents in the Trip Currency: 1250 is 12.50. */
  amount: number;
  /** The day it was paid, like 2027-02-01. */
  date: string;
  method: string;
  note: string;
  lastUpdated: string;
};

/** A Repayment as the Conductor sees it: also who it was from. */
export type ConductorRepayment = Repayment & { travelerId: string; name: string };

/** What the app sends to record or edit a Repayment. */
export type RepaymentRequest = Omit<Repayment, "id" | "lastUpdated"> & { travelerId: string };

/** What a Traveler gets from GET .../balance: their line with the Conductor (ADR 0012).
 * Worked out by the API on every read, never stored. */
export type MyBalance = {
  /** Their Shares in Expenses the Conductor paid. */
  totalShares: number;
  /** What they've repaid the Conductor. */
  totalRepaid: number;
  /** Positive: they owe the Conductor. Negative: the Conductor owes them. Zero: settled up. */
  balance: number;
  howToPay: string;
  /** Newest first. */
  repayments: Repayment[];
};
