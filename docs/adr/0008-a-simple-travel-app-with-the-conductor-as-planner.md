# A simple travel app, planned by the Conductor

The first Trip's group plans in Wanderlog, which holds lodging, flights and the itinerary but which the group finds convoluted and slow to learn. They found Travel Tabby easy to get around. So Travel Tabby is growing from a pre-trip expense tracker into a simple travel app: an itinerary of **Stops** and **Plans** sits beside the money, which doesn't change. What keeps it simple is the rule the money side already follows: **the Conductor plans and everyone else reads.** This widens the scope that ADR 0002 set, but only for the itinerary. ADR 0002's money rules still hold: the Conductor fronts every Expense, Travelers never add Expenses, and Travelers never owe each other.

Decided in a grilling session on 2026-12-15, before any of it was built.

**Release A: the itinerary, written only by the Conductor**

- A **Stop** is a named place with arrival and departure dates. Stops follow one another, never overlap, and must fall within the Trip's dates. A travel day can be the last day of one Stop and the first day of the next. A day trip is a Plan within its Stop, not a separate Stop.
- Each Stop has **Group Details**: lodging name, address, check-in and check-out times, Wi-Fi name and password, and one free-text Group notes box. The fixed fields can be laid out cleanly and copied with a tap. The free-text box covers everything else, such as a meeting point or a door code.
- A **Plan** has a title and a date. Optional: a time, a place and a note for the group. **Travel** (a flight or a train) is a kind of Plan, drawn between two Stops.
- An Expense can link to one Stop (its lodging) or one Plan (a boat tour). The link is optional and one-to-one, and a Plan can exist before its Expense does.
- Travelers still can't write anything, so the access model doesn't change in this release.

**Decisions a future reader might question**

- **A Plan stores its date, not its Stop.** The app works out the Stop from the date, so moving a Stop's dates moves its Plans with it. Storing both could let them disagree ("a Lisbon Plan dated during Paris"). On a travel day, a Plan that isn't Travel shows under the arriving Stop. A Plan on a day with no Stop, such as meeting at the airport before the first Stop, still shows in date order under a plain heading.
- **Times have no time zone.** "19:00" means 7pm wherever the group is that day, and a flight shows the time printed on the ticket. Nothing is converted. "Today" uses the date on the person's phone. Travelers think in local time, and converting would show an LA Traveler that dinner in London is at 11am.
- **Everyone sees every Plan, but a linked price shows only to Travelers with a Share.** The two Travelers skipping the boat tour still see it on the itinerary, without money. This keeps the existing rule that a Traveler never sees an Expense they have no Share in. The alternative, a "who's going" list on every Plan, would mean more for the Conductor to enter and more rules to build.
- **Deleting a Stop or Plan never deletes money.** A linked Expense stays and just loses its link.

**Release B: Travelers write their own things (its own ADR, written when it's built)**

Personal Notes and Checklists are the first time a Traveler writes data. That changes the access model, so it's a separate release with its own ADR and access tests. Agreed so far: each item is either private or shared with the whole Trip. Private means hidden from the Conductor too, and hidden in "Preview as Traveler". Only the author can edit a shared item, and the Conductor can delete one.

**Not now**

- **Filling a Stop or Plan from a forwarded booking email:** wait until the itinerary has been used on a real Trip, then extend Expense Drafts (ADR 0007).
- **Offline reading:** useful abroad, but storing data on the phone is new work. It will be a later ticket.
- **Travelers adding Stops or Plans, picking who can see a shared item, timed reminders, end times:** each is a step toward the Wanderlog the group found hard to learn.
