# Travelers log what they pay during the Trip

Until now the Conductor fronted every Expense and every debt was owed to the Conductor (ADR 0002). From here, any Traveler can log an Expense they paid, before or during the Trip, and pick who it's split with. Someone puts the group dinner on their card, logs it, and each person in it sees their Share and who they owe. This replaces ADR 0002's money rule.

Agreed in the grilling session for spike #144 on 2027-01-01.

**Why now**

ADR 0002 kept the app away from general expense-splitting, "a different and much larger product". Two things changed. The app became a travel app (ADR 0008), so the group will already have it open every day on the Trip for Today, the Stops and the Plans. Sending them to Splitwise or a group chat for dinners splits the Trip across two apps, which is the convoluted feel the group disliked in Wanderlog. And the first outsider to see the app, the Conductor's sister, asked straight away whether Travelers could add Expenses, picturing a trip with her own friends. What keeps this from becoming Splitwise is the "Won't build" list below.

**The rules**

- **One kind of Expense, with a Payer.** An Expense gains one field, its **Payer** ("Paid by" on screen): the Traveler who paid for it. Nothing else about Expenses, Shares or splitting changes.
- **You log only what you paid.** The Payer is always whoever logs the Expense. There's no "paid by" picker, so nobody can put a debt in someone else's name. A Traveler added by name only gets an email and signs in to log anything.
- **A Traveler's Add Expense form** has description, amount, date, Category, the split and a private note. The split works as the Conductor's does: evenly among the Travelers ticked, or a custom amount each. The Payer can leave themselves out ("I bought your two tickets"). Only the Conductor has Booking Confirmations, the Forwarding Address and Expense Drafts, and only the Conductor links an Expense to a Stop or Plan.
- **The Payer absorbs the leftover cents** of an even split, falling back to roster order when the Payer isn't in it. For pre-trip Expenses that's the Conductor, as before.
- **A new Category, Food,** for meals and drinks, open to everyone.
- **One Trip Currency (ADR 0001).** Whoever logs an Expense converts it first, at what their card charged.
- **Only the Payer edits or deletes an Expense,** at any time, even after Repayments. The Conductor can't change an Expense someone else paid, even one they have a Share in. If a Share looks wrong, you tell the Payer.
- **A Balance is per pair, netted.** Each Traveler has one Balance with each person they've shared money with, the Conductor included: "You owe Sam $28" is the $40 Sam paid for you minus the $12 you paid for Sam. A line reads "You owe Sam $28", "Sam owes you $12" or "Settled up". There's no overall total across people, and debts are never rerouted.
- **The person who received the money records the Repayment,** by tapping a line where someone owes them ("Record a Repayment from Sam", with the amount filled in). Only they edit or delete it. There's no confirm step. A Repayment counts against the pair's Balance, never a particular Expense.
- **Repayment Status and Credit are retired.** Overpaying only flips a line's direction, so Credit isn't needed, and Unpaid, Partially paid and Paid stop making sense when a line can flip.
- **You see your own money.** Everyone, the Conductor included, sees only the Expenses they have a Share in or paid. On an Expense you paid you see every Share. On any other you see only your own. The private note is seen only by the Payer. Nobody sees a Balance between two other people.
- **The Conductor's Dashboard shows the Conductor's own lines:** what each Traveler owes the Conductor, or what the Conductor owes them.
- **Preview as Traveler shows only what the Conductor is part of:** the previewed Traveler's Expenses that the Conductor is also in or paid, and their line with the Conductor, with a note that some of their Expenses aren't shown. Their private notes on Expenses they paid are left out, as Private Personal Notes are.
- **Deactivated Travelers keep today's rules.** They read their Expenses and lines but can't log or edit Expenses or record Repayments, and nobody can add them to a new Expense or record a Repayment to or from them until they're reactivated.
- **The Traveler-paid-a-vendor workaround is retired.** ADR 0002 recorded a Traveler paying a vendor as a Repayment with a note. Now they log it as their own Expense. Repayments already recorded that way stay as they are.

**Decisions a future reader might question**

- **Pair by pair, not simplified.** Debt simplification would cut a Venmo or two, but it tells people to pay someone they never shared anything with, and nobody can check it in their head. A pair's line can be checked by hand from the Expenses both people see.
- **The Conductor doesn't see Expenses they're not part of.** Three Travelers' own excursion is their business. The second pair of eyes is still there: everyone in an Expense sees it, and the Payer sees every Share, so a dinner logged twice or split wrong is caught by the people it's about.
- **No "paid by" picker.** It would let a Traveler added by name only have their Expenses logged for them, but it would also let anyone create a debt in someone else's name, and leave the private note with no clear owner.
- **Old records aren't rewritten.** An Expense stored without a Payer was paid by the Conductor, and a Repayment stored without a recipient went to the Conductor. The code reads them that way, and a test covers it. New records store both. This is safe because a Trip has exactly one Conductor, who never changes, and it avoids a one-off backfill script on both stages.
- **Not a second kind of Expense.** A "Trip Expense" with its own list would have meant two words for money someone fronted, two lists and two sets of tests.

**Consequences**

- `money.py` works out a Balance for each pair, and "the Conductor has no Balance" goes. `access.py` decides which Expenses, Shares and lines a Viewer sees, including previews. Travelers' Expense and Repayment writes use the single edit rule for a Traveler's own items. These land in the modules refactors #147, #148 and #149 give each rule.
- A Traveler with Expenses they paid has money history, so they can be deactivated but never deleted.
- Access tests cover Payer, Share holder, the Conductor, another Traveler, a deactivated Traveler and a preview, for Expenses, their private notes, lines and Repayments.
- The Traveler's Expenses tab changes most. A throwaway prototype comes before it's built.
- The demo's seed gains trip Expenses paid by Travelers and a Repayment between two Travelers. Visitors can log their own, and the nightly reset clears them.

**Won't build**

- Debt simplification
- More than one currency, or exchange rates (ADR 0001)
- Logging an Expense someone else paid
- A confirm step for Repayments, or disputes
- Money moving through the app, or payment links to Venmo or Zelle
- Reminders or notifications ("Sam, you owe $28")
- Balances across Trips, or with people outside a Trip
- Booking Confirmations, the Forwarding Address, Expense Drafts, or Stop and Plan links for Travelers

**Not now**

- **Splitting a dinner by item, optionally filled in from a photo of the receipt,** parked together as spike #157. Not everyone orders the same: one person has an appetizer and a drink while others have mains. For now the Payer enters a custom amount for each person. Splitting by item would be a third way to work out the Shares in the form, next to "evenly" and "custom amounts". The Shares it saves are the same, so nothing in this ADR's money or access rules has to change for it. A receipt photo makes it practical, because nobody wants to type eight items on a phone, and it works abroad too: the receipt gives each person's proportion in any currency, and the card statement gives the total in the Trip Currency (ADR 0001). It's postponed because it's one of the things that makes general expense-splitting heavy (whether items are stored, shared plates, how tax and tip are spread, editing items later), and because a photo has no text to check the model's quoted lines against (ADR 0006). Using the app on the Trip will show whether custom amounts are enough.
