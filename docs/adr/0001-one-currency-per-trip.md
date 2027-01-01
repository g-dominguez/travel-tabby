# One currency per Trip, converted at entry

Every amount on a Trip is recorded in a single Trip Currency (USD for the first Europe trip, even though many bookings are priced in EUR). When something is paid in another currency, the Conductor logs what the card actually charged, so there are no exchange rates stored, looked up, or locked in. We considered storing each Expense's original currency alongside a converted amount, but the Travelers repay in USD via Venmo/Zelle, and the card statement is already the source of truth.

**Later note (ADR 0012):** Travelers now log Expenses too. Whoever logs one converts it first, at what their card charged, and Repayments between Travelers are in the Trip Currency as well.
