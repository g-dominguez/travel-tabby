# Travelers write their own Personal Notes and Checklists

Until now only the Conductor wrote anything: Travelers read the itinerary and their own money (ADR 0002, ADR 0008). Release B gives every Traveler two things of their own: a **Personal Note** on each Stop, each Plan and the Trip, and a **Checklist** for the Trip. This is the first time a Traveler writes data, and the first time a Trip holds something the Conductor can't see, so it changes the access model. The money rules don't change: Travelers still never add Expenses or Repayments.

Agreed in the grilling sessions of 2026-12-15, with the open points settled on 2026-12-16.

**The rules**

- Each Personal Note and each of a Traveler's own Checklist items is **Private** or **Shared** with the whole Trip, and the author can switch it either way at any time. Nothing in between: no picking who sees it.
- **Private means only the author.** The Conductor doesn't see it, and neither does "Preview as Traveler".
- **Shared** items show the author's name. Only the author edits a Shared item. The Conductor can delete one but not edit it. Everyone else reads it.
- A Shared Checklist item is read-only for everyone else. It shows on the Checklist under "Shared by others", with the author's name and whether they've ticked it. It never goes on anyone else's list.
- **Group Items** are the Conductor's way to put something on everyone's list ("Passport valid 6+ months"). The Conductor adds, edits and deletes them. Each person ticks their own copy. The Conductor sees who has ticked each one, and a Traveler sees only their own ticks.
- The Conductor is a Traveler here too, with their own Personal Notes and Checklist under the same rules.
- A deactivated Traveler can still read the itinerary and their own Personal Notes and Checklist, but can't change anything. What they shared stays visible.
- The Trip-wide Personal Note and the Checklist live on everyone's Home, the Conductor's included. (They started on everyone's Trip tab; #116 moved them to Home and left the Trip tab to the Conductor's admin.) A Stop's notes are at the bottom of its Stop page. A Plan's notes show when its row on the Itinerary is tapped open, since Plans have no page of their own.

**Decisions a future reader might question**

- **Privacy is enforced by the API, not the app.** A Private item is never sent to anyone but its author, so no browser bug or curious Traveler with developer tools can reveal one. The app only shows what it receives.
- **A preview is no longer exactly the previewed Traveler's view.** Until now, "Preview as Traveler" ran the same code as that Traveler's own request (`access.Viewer`), and handlers never needed to know which it was. Now the viewer records that it's a preview, and a preview leaves out that Traveler's Private items. Previews stay read-only.
- **Deleting a Stop or Plan warns with a count that includes Private notes.** "Deleting London also deletes 5 Personal Notes." That count tells the Conductor that Private notes exist, though never what they say or whose they are. We chose it over counting only Shared notes because the Conductor is deleting other people's writing and should know how much. It's the one place the Conductor learns anything about Private items.
- **The Conductor can see who has ticked each Group Item.** A Group Item is the Conductor's request to the group, and following up ("Ana, have you checked your passport?") is the point. A Traveler's own items stay under the Private and Shared rule.
- **One Personal Note per Traveler per Stop, Plan or Trip, enforced by its key.** _Replaced by [ADR 0010](0010-personal-notes-become-a-timeline.md): any number of notes, shown as a Notes timeline._ A note is stored under the Trip, keyed by what it's on and by its author, so writing it again replaces it and two can't exist. That also bounds how many notes a Stop or Plan can have (one per Traveler), so deleting one, with its notes and the link from its Expense, fits in one transaction.

**Consequences**

- Deleting a Traveler (allowed only with no money history) also deletes their Personal Notes, Checklist items and Group Item ticks.
- Deleting a Group Item deletes everyone's tick on it.
- Each write route checks that the item is the caller's own, except the Conductor's delete of a Shared item. Access tests cover every combination of author, Conductor, other Traveler, deactivated Traveler and preview, for both Private and Shared.

**Not now**

- Copying someone's Shared Checklist item onto your own list: a Group Item covers the common case, so it can wait until someone asks.
- A page for each Plan: the expanding row is enough while Plans are short. It's an easy step if Plans grow.
- Sharing with only some people, comments on notes, and reminders: each moves toward the complexity of Wanderlog, which the group finds hard to learn.
