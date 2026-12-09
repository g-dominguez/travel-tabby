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

export type RepaymentStatus = "Unpaid" | "Partially paid" | "Paid" | "Credit";

/** What a Traveler gets from GET .../balance. Worked out by the API on every read, never stored. */
export type MyBalance = {
  totalShares: number;
  totalRepaid: number;
  /** Shares minus Repayments. Negative is a Credit. */
  balance: number;
  /** null until they have a Share or a Repayment. */
  status: RepaymentStatus | null;
  howToPay: string;
  /** Newest first. */
  repayments: Repayment[];
};
