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

/** A Repayment the viewer sent, as they see it: who it went to. */
export type SentRepayment = Repayment & { sentTo: { travelerId: string; name: string } };

/** What GET .../repayments lists: every Repayment the viewer received (with who from) or sent (with who to). */
export type ListedRepayment = ConductorRepayment | SentRepayment;

/** What the app sends to record or edit a Repayment. */
export type RepaymentRequest = Omit<Repayment, "id" | "lastUpdated"> & { travelerId: string };

/** What a Traveler gets from GET .../balance: their line with the Conductor (ADR 0012).
 * Worked out by the API on every read, never stored. */
export type MyBalance = {
  /** Their Shares in Expenses the Conductor paid. */
  totalShares: number;
  /** What they've repaid the Conductor. */
  totalRepaid: number;
  /** The Conductor's Shares in Expenses they paid. */
  conductorShares: number;
  /** What the Conductor has repaid them. */
  conductorRepaid: number;
  /** totalShares - totalRepaid - conductorShares + conductorRepaid.
   * Positive: they owe the Conductor. Negative: the Conductor owes them. Zero: settled up. */
  balance: number;
  howToPay: string;
  /** Those between them and the Conductor, either way, newest first. */
  repayments: BalanceRepayment[];
};

/** A Repayment on the Balance card: one they sent the Conductor, or one the Conductor sent them, with who from. */
export type BalanceRepayment = Repayment & { travelerId?: string; name?: string };

/** What GET .../lines answers: the viewer's line with each person they've shared money with.
 * Worked out by the API on every read, never stored. Positive: the viewer owes them. Negative: they owe the viewer. */
export type Line = { travelerId: string; name: string; balance: number };
