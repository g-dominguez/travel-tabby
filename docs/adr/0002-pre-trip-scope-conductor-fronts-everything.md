# Pre-trip scope: the Conductor fronts every Expense

v1 tracks only pre-trip bookings, replacing the Conductor's Google Sheets. Every Expense is paid by the Conductor, and every debt is owed to the Conductor: there is no "paid by" field and no debts between Travelers. This keeps a Balance as a simple sum (Shares minus Repayments) and keeps the app away from general expense-splitting, which is a different and much larger product. If a Traveler ever pays a vendor directly, it's recorded as a Repayment with a note.

**Later note (ADR 0008): the itinerary is in scope, the money rules are not changed.** Travel Tabby now also holds the Trip's Stops and Plans, which the Conductor writes. Everything above still holds for money: no "paid by" field, no Traveler-entered Expenses, no debts between Travelers.

**Later note (ADR 0012): the money rule above is replaced.** Any Traveler can now log an Expense they paid, before or during the Trip. Each Expense has a Payer, a Balance is worked out for each pair of people, and Repayments go between any two Travelers. The workaround of recording a Traveler's payment to a vendor as a Repayment with a note is retired: they log it as their own Expense. See [ADR 0012](0012-travelers-log-what-they-pay-during-the-trip.md).
