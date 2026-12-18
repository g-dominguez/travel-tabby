# Personal Notes become a timeline

ADR 0009 gave each Traveler one Personal Note on the Trip, each Stop and each Plan. People want to keep several: a hotel reference, a train booking and a reminder on the same Stop. So a Traveler can now write any number of Personal Notes in each place, and each place shows them as one **Notes timeline**. Everything else in ADR 0009 stands: the Private and Shared rule, who can edit and delete, and privacy enforced by the API.

Agreed in the grilling session of 2026-12-17, after comparing three prototypes (a list per person, a timeline, a real chat) on a design canvas.

**The rules**

- Any number of Personal Notes per Traveler on the Trip, each Stop and each Plan. There's no limit.
- A note has no title field. Its first line is its title, shown in bold. A long note folds, with "Show more".
- Each note is Private or Shared on its own, and the author can switch it either way. A new note starts Private.
- The Notes timeline shows everyone's Shared notes and your own Private ones together, oldest first and newest at the bottom, grouped by day, each with its author and when it was written. Your Private ones are marked "Private, only you". "Add a note" sits at the bottom.
- Only the 5 most recent notes show at first, with "Show N earlier notes" above them, so a busy Stop, a Plan's row or Home doesn't fill up with notes.
- Editing a note keeps its place in the timeline, and it isn't marked as edited.

**Decisions a future reader might question**

- **A timeline, not a chat.** We tried a real chat too, with replies, "seen by" and notifications. It's more than the group needs, and ADR 0009 already ruled out comments and reminders as steps toward the complexity of Wanderlog. The timeline keeps the chat's reading order without those extras.
- **Deleting a Stop or Plan is now parent-first.** Until now a Stop or Plan, its notes and its Expense's link went in one transaction, which was bounded because each Traveler had at most one note there. A DynamoDB transaction holds at most 100 changes, and unlimited notes can pass that. We chose not to cap notes, because a cap per person still breaks once a Trip has enough Travelers. So the Stop or Plan goes first, with its Expense's link in the same write, and its notes are swept up after. Saving a note checks in the same write that its Stop or Plan is still there, so no note can arrive after the sweep. If the sweep stops partway, the leftover notes belong to something nobody can open, and they're harmless. Deleting a Group Item already works this way.
- **Each note has a server-generated ID and the time it was written.** It's stored under what it's on and its ID, like Checklist items. The time orders the timeline. No edit time is kept, since nothing shows it.
- **Notes from before this change are read as they are, with no migration.** They're stored under their author's ID and carry no time. That author ID serves as their note ID, which is unique since there was one per author per place. With no time, they sort first. We chose this over a one-off script that rewrites real data. The rule is small, and a migration can still be run later.

**Consequences**

- The delete warning still counts every note on a Stop or Plan, Private ones included (ADR 0009). It's counted before the parent-first delete.
- Deleting a Traveler already removes their notes in batches, found by author, so unlimited notes and notes in the old shape both go with them.
- The note routes address a note by its ID instead of its author.
