# Travel Tabby

A simple app for a group trip: where the group is going and when, and who owes whom for what the group paid for, before and during the Trip. No money moves through the app.

## Language

### Trips and people

**Trip**:
A named, reusable space for one group journey, with its own people, Stops, Plans, Expenses and Repayments. Each Trip has a single Trip Currency.

**Traveler**:
A person on a Trip, the Conductor included. The same person can be a Traveler on many Trips. A Traveler with any Shares, Expenses they paid or Repayments is never removed, only deactivated. One with no money history, such as a duplicate added by mistake, can be deleted once deactivated.
A deactivated Traveler can't be added to new Expenses or get new Repayments until reactivated, but keeps the ones they have.
A Traveler can be added by name only, and is included in Expenses like anyone else. Their email is what lets them sign in. The Conductor can add or change a Traveler's email, but not remove it, and can't change their own.
_Avoid_: Member, TripMember, friend, user

**Sign-in Status**:
Whether a Traveler can sign in to a Trip yet, and whether they have: **No email yet**, **Not signed in yet**, or **Signed in**. A Traveler is Signed in from the first time they open the Trip, and from then on their email is locked. It is per Trip, not per person. The Conductor is Signed in from the moment they create the Trip, and previewing as a Traveler doesn't sign that Traveler in.
_Avoid_: Joined, invited, active (active means not deactivated)

**Conductor**:
The one Traveler who organizes a Trip: they create it, add its Travelers and write its itinerary. A Trip has exactly one Conductor.
_Avoid_: Admin, organizer, cardholder

**Planner**:
A Conductor on Travel Scout's allow-list, who can open Travel Scout from the header's Trips | Scout switch to search for award and cash flights. Planner is Travel Scout's word for the same person.
_Avoid_: Scout user, searcher

### Itinerary

**Stop**:
A place the group stays during a Trip, with arrival and departure dates within the Trip's dates. Stops follow one another and never overlap, though a travel day can end one Stop and begin the next.
_Avoid_: City, destination, leg

**Group Details**:
What everyone on the Trip needs to know about a Stop: its lodging, address, check-in and check-out times, Wi-Fi and any notes for the group.
_Avoid_: Stop info, logistics

**Plan**:
Something on the itinerary for a given date, with an optional time and place: a dinner, a boat tour, a flight. A Plan belongs to whichever Stop its date falls in, and on a travel day to the Stop being arrived at. Its time is local to wherever the group is that day. It can have an Expense or not.
_Avoid_: Event, activity (Activities is a Category), itinerary item, reminder

**Travel**:
A Plan for getting from one Stop to the next, such as a flight or a train.
_Avoid_: Journey, transfer, leg

### Notes and Checklists

**Personal Note**:
One Traveler's own free-text note on a Stop, a Plan or the Trip, such as their own booking reference. A Traveler can write any number on each. Its first line is its title. Each one is Private or Shared.
_Avoid_: Comment, memo, note (alone, it's ambiguous with a Stop's Group notes and a Plan's note for the group)

**Notes timeline**:
The Personal Notes on one Stop, Plan or the Trip that you can see (everyone's Shared ones and your own Private ones), in the order they were written.
_Avoid_: Chat, thread, feed (there are no replies or notifications)

**Checklist**:
One Traveler's own to-do list for a Trip: their own items plus the Group Items. Each person ticks off their own.
_Avoid_: To-do list, packing list, tasks

**Group Item**:
A Checklist item the Conductor puts on everyone's Checklist. Each Traveler ticks their own, and the Conductor sees who has.
_Avoid_: Shared item (Shared means something else), task

**Private**:
Seen only by its author: not by other Travelers, not by the Conductor, and not in Preview as Traveler.
_Avoid_: Hidden, personal

**Shared**:
Seen by everyone on the Trip, with the author's name. Only the author edits it, and the Conductor can delete it. A Shared Checklist item is read by others, never added to their list.
_Avoid_: Public, visible

### Money

**Trip Currency**:
The single currency every amount on a Trip is recorded in. Anything paid in another currency is converted at what the card actually charged before it is logged.
_Avoid_: Settlement currency, base currency

**Expense**:
Something one Traveler, its Payer, paid for on behalf of some or all Travelers: a pre-trip booking (lodging, flights, trains) or something paid during the Trip, such as a group dinner. Its date is the day it was paid (for a card, the day it was charged). An Expense the Conductor paid can be for one Stop (its lodging) or one Plan.
_Avoid_: Booking, charge, cost

**Payer**:
The Traveler who paid for an Expense, shown as "Paid by". It's always whoever logged the Expense. Only the Payer edits or deletes it and sees its private note, and the Payer sees every Share in it. An Expense stored without a Payer was paid by the Conductor.
_Avoid_: Cardholder, fronter, buyer

**Booking Confirmation**:
The text of a vendor's email about a booking, which the Conductor pastes in or forwards to the Trip's Forwarding Address so an Expense can be filled in from it. No Expense exists until the Conductor reviews it and presses Save. A Booking Confirmation is never kept whole and isn't a receipt: a forwarded one lives on only as an Expense Draft.
_Avoid_: Receipt, booking email, invoice

**Forwarding Address**:
A Trip's private email address that the Conductor forwards Booking Confirmations to. Only email from the Conductor is accepted. Replacing it retires the old address at once.
_Avoid_: Inbox, Trip email

**Expense Draft**:
A proposed Expense made from a forwarded Booking Confirmation, waiting for the Conductor to review it. Only the Conductor sees it. Save turns it into an Expense; otherwise it is discarded, or removed after 30 days.
_Avoid_: Pending expense, suggestion

**Category**:
One of a fixed set of Expense kinds: Lodging, Flights, Trains, Activities, Food, Other.

**Share**:
The portion of one Expense owed by one Traveler. An Expense's Shares always add up exactly to its total. The Payer can have a Share or not, and absorbs any leftover cents from an even split they're in.
_Avoid_: Split, portion, per-person cost

**Repayment**:
Money one Traveler sent another outside the app (Venmo, Zelle, cash) to pay back what they owe, recorded by the Traveler who received it. A Repayment stored without a recipient went to the Conductor.
_Avoid_: Payment (ambiguous: a Payer also pays vendors), reimbursement

**Balance**:
What one Traveler owes another on a Trip, netted into one figure for the pair: their Shares in Expenses the other paid, minus the other's Shares in Expenses they paid, less what they've repaid the other, plus what the other has repaid them. It reads "You owe Sam $28", "Sam owes you $12" or "Settled up". Repayments count against the pair's whole Balance, never against a particular Expense. There's no overall Balance across people, and a debt is never rerouted through someone else.
_Avoid_: Remaining, outstanding, Credit, net total
