# Travel Tabby

Tracks what each person on a group trip owes the organizer for pre-trip bookings, and what they've paid back. No money moves through the app.

## Language

### Trips and people

**Trip**:
A named, reusable space for one group journey, with its own people, Expenses and Repayments. Each Trip has a single Trip Currency.

**Traveler**:
A person on a Trip, the Conductor included. The same person can be a Traveler on many Trips. A Traveler with any Shares or Repayments is never removed, only deactivated. One with no money history, such as a duplicate added by mistake, can be deleted once deactivated.
A deactivated Traveler can't be added to new Expenses or get new Repayments until reactivated, but keeps the ones they have.
A Traveler can be added by name only, and is included in Expenses like anyone else. Their email is what lets them sign in. The Conductor can add or change a Traveler's email, but not remove it, and can't change their own.
_Avoid_: Member, TripMember, friend, user

**Sign-in Status**:
Whether a Traveler can sign in to a Trip yet, and whether they have: **No email yet**, **Not signed in yet**, or **Signed in**. A Traveler is Signed in from the first time they open the Trip, and from then on their email is locked. It is per Trip, not per person. The Conductor is Signed in from the moment they create the Trip, and previewing as a Traveler doesn't sign that Traveler in.
_Avoid_: Joined, invited, active (active means not deactivated)

**Conductor**:
The one Traveler who organizes a Trip, fronts every Expense, and receives every Repayment. A Trip has exactly one Conductor.
_Avoid_: Admin, organizer, cardholder

### Money

**Trip Currency**:
The single currency every amount on a Trip is recorded in. Anything paid in another currency is converted at what the card actually charged before it is logged.
_Avoid_: Settlement currency, base currency

**Expense**:
A pre-trip booking the Conductor paid for, on behalf of some or all Travelers (for example lodging, flights or trains). Its date is the day the card was charged.
_Avoid_: Booking, charge, cost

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
One of a fixed set of Expense kinds: Lodging, Flights, Trains, Activities, Other.

**Share**:
The portion of one Expense owed by one Traveler. An Expense's Shares always add up exactly to its total. The Conductor has Shares too, and absorbs any leftover cents from an even split.
_Avoid_: Split, portion, per-person cost

**Repayment**:
Money a Traveler sent the Conductor outside the app (Venmo, Zelle, cash), recorded by the Conductor.
_Avoid_: Payment (ambiguous: the Conductor also pays vendors), reimbursement

**Balance**:
What a Traveler still owes the Conductor on a Trip: the sum of their Shares minus the sum of their Repayments. Repayments count against the whole Balance, never against a particular Expense. A negative Balance is a **Credit**. The Conductor has no Balance.
_Avoid_: Remaining, outstanding

**Repayment Status**:
A label derived from a Traveler's Balance and Repayments: Unpaid, Partially paid, Paid, or Credit. Never set by hand.
_Avoid_: Payment status
