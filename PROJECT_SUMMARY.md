# Travel Tabby: Project Summary

> Agreed design for v1, plus the itinerary added in Release A ([ADR 0008](docs/adr/0008-a-simple-travel-app-with-the-conductor-as-planner.md)) and Travelers' own Personal Notes and Checklists in Release B ([ADR 0009](docs/adr/0009-travelers-write-personal-notes-and-checklists.md)), with the notes shown as a Notes timeline ([ADR 0010](docs/adr/0010-personal-notes-become-a-timeline.md)), and Travelers logging what they pay during the Trip ([ADR 0012](docs/adr/0012-travelers-log-what-they-pay-during-the-trip.md)). Vocabulary lives in [GLOSSARY.md](GLOSSARY.md); significant decisions are recorded in [docs/adr/](docs/adr/).

## What it is

Travel Tabby is a simple travel app for a group trip. The **Conductor** plans the Trip as a series of **Stops** and **Plans**, and everyone on the Trip reads it: where the group is staying, the address and Wi-Fi, what's on each day. It grew out of tracking pre-trip expenses, which is still at its core. On the money side, the Conductor books things up front, logs each **Expense** and how it's split into **Shares**, and records **Repayments** as **Travelers** pay them back. Travelers can log what they pay too. Each Traveler signs in and sees their own **Balance** with each person: who they owe, and who owes them.

It replaces two linked Google Sheets: a private one the Conductor maintains and a group-facing one showing each booking and the per-person cost. The itinerary is meant to replace the group's use of Wanderlog, which holds the same information but which the group found convoluted and slow to learn. Simplicity is the point.

The app **does not** move money. Repayments happen outside the app (Venmo, Zelle, cash). The Conductor records them.

## Why

1. **Real use:** a cleaner, private experience for the group than a shared spreadsheet.
2. **Portfolio:** a public GitHub project showing a full-stack, serverless AWS app built and deployed with infrastructure as code and CI/CD.

## Scope

v1 covers **pre-trip expenses only** (lodging, flights, trains booked ahead of time). The Conductor fronts every Expense, and every debt is owed to the Conductor. See [ADR 0002](docs/adr/0002-pre-trip-scope-conductor-fronts-everything.md). _Replaced by ADR 0012, below._

Release A adds the **itinerary**: Stops, their Group Details, and Plans, all written by the Conductor. The money rules don't change. See [ADR 0008](docs/adr/0008-a-simple-travel-app-with-the-conductor-as-planner.md).

Release B lets **Travelers write their own things**: Personal Notes on the Trip, each Stop and each Plan, and a Checklist, each item Private or Shared. It's the first time a Traveler writes data, and the first time a Trip holds something the Conductor can't see. The money rules still don't change: Travelers never add Expenses or Repayments. See [ADR 0009](docs/adr/0009-travelers-write-personal-notes-and-checklists.md).

**Travelers log what they pay** (spike #144; the screens landed in #155, the demo and smoke tests follow in #156): any Traveler logs an Expense they paid, before or during the Trip, and picks who it's split with. Each Expense has a **Payer**, a Balance is worked out for each pair of people, and Repayments go between any two Travelers. Everyone sees only the Expenses they're part of. It stays a simple, checkable split, not a Splitwise clone: no debt simplification, one currency, and no reminders. See [ADR 0012](docs/adr/0012-travelers-log-what-they-pay-during-the-trip.md). Each build ticket updates the rest of this summary as it lands.

The app is generic and reusable: each **Trip** is its own named space with its own Travelers, Expenses and Repayments. One Traveler can be on many Trips; each Trip has exactly one Conductor.

## First trip at a glance

- 6 Travelers, Conductor included
- All amounts in USD
- Most Expenses are split evenly 6 ways. Some belong to a subset: e.g. the cash portion of two award flights is one Expense with two Shares (one Traveler and the Conductor).

## Roles

| Role | Can do |
|---|---|
| **Conductor** | Create Trips, add Travelers, link an Expense they paid to a Stop or Plan and give it a booking reference, fill one from a Booking Confirmation, the Forwarding Address or Expense Drafts, add/edit/delete Stops, Group Details and Plans, add/edit/delete Group Items and see who has ticked each, delete (not edit) anyone's Shared Personal Notes and Checklist items, see their own line with every Traveler on the Dashboard, preview the app as any Traveler. Also a Traveler, with everything in the row below |
| **Traveler** | See the Trip roster (names of active Travelers, to split with, but no emails), every Stop, its Group Details and every Plan, the Expenses they paid or have a Share in, and their own lines and Repayments. Log Expenses they paid (description, amount, date, Category, the split and a private note) and edit or delete them, and record Repayments they received and edit or delete them. Write their own Personal Notes and Checklist items, each Private or Shared, tick their own copy of each Group Item, and read everyone else's Shared notes and items |

Nobody, the Conductor included, sees a Balance or Repayment between two other people, or an Expense they didn't pay and have no Share in. On an Expense someone else paid you see only your own Share, and only its Payer sees its private note. A Plan or Stop linked to an Expense shows its price only to Travelers with a Share in it. A **Private** Personal Note or Checklist item is seen only by its author: not by the Conductor, and not in "Preview as Traveler". This is enforced in the API based on the signed-in identity, not just hidden in the UI.

## Money rules

- **One currency per Trip.** Anything priced in another currency is logged at what the card actually charged. No exchange rates are stored. See [ADR 0001](docs/adr/0001-one-currency-per-trip.md).
- **Amounts are integer cents.**
- **Splitting:** tick which Travelers are included (default: everyone) and the total splits evenly; custom per-Traveler amounts are the fallback. No percentages.
- **Every Expense has a Payer**, who paid for it, and every Repayment a sender and a recipient. One stored before these existed was paid by, or sent to, the Conductor (ADR 0012).
- **Shares always sum exactly to the Expense total.** On an even split, everyone else gets the rounded-down amount and the Payer's Share absorbs the leftover cents (roster order when the Payer isn't in it). The Payer may have no Share.
- **A Balance is per pair, netted** (ADR 0012): what A owes B is A's Shares in Expenses B paid, minus B's Shares in Expenses A paid, less what A repaid B, plus what B repaid A. It reads "owes", "is owed" or "Settled up". Repayments count against the pair's whole Balance, never a specific Expense. There's no overall total and no debt simplification. The Conductor has a Balance with each Traveler like anyone else.
- **Shares are fixed when an Expense is saved.** Adding or deactivating a Traveler never re-splits existing Expenses; their Payer edits them by hand.
- **You log only what you paid** (ADR 0012): the Payer is always whoever logs the Expense, and there's no "paid by" picker. **The person who received the money records a Repayment**, from anyone on the Trip but themselves. There's no confirm step.
- **Edits:** only its Payer edits or deletes an Expense, and only its recipient a Repayment, at any time, even after Repayments. Not even the Conductor changes an Expense someone else paid, even one they have a Share in. Each shows a "last updated" date. Deleting an Expense deletes its Shares.
- **Deactivated Travelers** can't log or edit Expenses or record Repayments, and nobody can add them to a new Expense or record a Repayment from them until they're reactivated. A preview is read-only.
- **Someone who paid an Expense or received a Repayment** has money history nobody else can clear, so they can be deactivated, never deleted.

## Core features (v1)

**Conductor**
- Create a Trip with a name, dates and a free-text "How to pay me" field
- Add Travelers by name and email; deactivate (never remove) a Traveler with money history
- Add an Expense: description, date charged, total, Category, booking link/reference (visible to included Travelers), private note (Conductor only), and Shares
- Record a Repayment: Traveler, amount, date, method, note
- Dashboard, at the top of the Conductor's Expenses tab (their Home is the same as a Traveler's): total charged, the Conductor's own Shares, total owed by others, Repayments received, outstanding; plus a row per Traveler with Shares, repaid and their Balance with the Conductor, and under Shares and Repaid the Conductor's own the other way, when there are any
- **Preview as Traveler:** read-only view of what a given Traveler sees, through the same API rules, except that it leaves out that Traveler's Private Personal Notes and Checklist items

**Itinerary (Release A)**
- The Conductor adds **Stops** (name, arrival and departure dates). Stops never overlap and must fall within the Trip's dates. Shortening the Trip so that a Stop falls outside it is refused, with the Stop named.
- Each Stop has **Group Details**: lodging name, address (a map link), check-in and check-out times, Wi-Fi name and password (copied with a tap), and a free-text Group notes box.
- The Conductor adds **Plans**: a title and a date, with an optional time (local, no time zone), place and note for the group. **Travel** Plans are drawn between Stops. Within a day, untimed Plans come first, then by time.
- A Plan's Stop is worked out from its date. On a travel day, non-Travel Plans go under the arriving Stop. Plans on days with no Stop show in date order under a plain heading.
- An Expense can link to one Stop (its lodging) or one Plan, optionally and one-to-one. Deleting the Stop or Plan keeps the Expense and only removes the link.
- **Itinerary tab:** Stops in date order with Travel between them. Tapping a Stop opens its page, with its Group Details and Plans.
- Everyone on the Trip, deactivated Travelers included, sees every Stop and Plan.

**Personal Notes and Checklists (Release B)**
- **Personal Notes**: any number of free-text notes per Traveler on the Trip, on each Stop and on each Plan (for example their own flight's booking reference). A note's first line is its title, in bold; a long note folds, with "Show more" (ADR 0010).
- Each place shows one **Notes timeline**: everyone's Shared notes and your own Private ones, oldest first and grouped by day, each with its author and the time it was written. Only the 5 most recent show at first, with "Show N earlier notes" above them, and "Add a note" sits at the bottom. A new note starts Private. Editing a note keeps its place.
- A **Checklist**: one per Traveler per Trip, of their own items, each ticked or not.
- The Conductor adds **Group Items** that appear on everyone's Checklist, the Conductor's included. Each person ticks their own copy. The Conductor sees who has ticked each one; a Traveler sees only their own tick.
- Each Personal Note and Checklist item is **Private** or **Shared** with the whole Trip, and its author can switch it either way at any time. Nothing in between. Shared ones show the author's name. Only the author edits a Shared one; the Conductor can delete it but not edit it.
- A Shared Checklist item is read-only for everyone else: it shows under "Shared by others" with the author's name and their tick, and never goes on anyone else's list.
- Deleting a Stop or Plan deletes its Personal Notes, after a warning that says how many, Private ones included. That count is the one thing the Conductor learns about Private notes.
- Deactivated Travelers can read their own notes and Checklist but not change them, and what they shared stays visible.
- The Checklist and the Trip's Notes timeline live on everyone's Home. A Stop's timeline is at the bottom of its Stop page, and a Plan's shows when its row on the Itinerary is tapped open.

**Traveler**
- Sign in (invite-only)
- **Home:** the Trip's dates, a countdown and the Stops, then the Trip's Notes timeline and their Checklist. Once the Trip starts, Home opens with **Today**: the current Stop and today's Plans (by the phone's date). The money is on the Expenses tab, not Home.
- **People** (on Expenses): one card per person they owe or who owes them ("You owe Sam 28.00", "Priya owes you 12.00"), with no overall total, and everyone they're settled up with on one line. Tapping a card opens that person's page: the line, the Expenses and Repayments between the two, then **Record a Repayment from Priya** (filled in with what she owes, and editable) when she owes them, the Conductor's "How to pay me" text when they owe the Conductor, or a note that the other person records it once paid.
- **Expenses** (on Expenses): each Expense they paid or have a Share in, marked "You paid" or "Paid by Sam", with its total and their Share; on one they paid, every Share and their private note. A by-Category breakdown of their own Shares.
- **Add an Expense they paid**, in three steps: amount, what it was for and Category; who it's for, split evenly or by custom amounts, with what each owes as the API works it out (the Payer can leave themselves out); then the date and a private note. Only its Payer edits or deletes an Expense.
- **Roster:** names of the Trip's Travelers
- Lands on their most recent Trip; a small Trip switcher appears only when they're on more than one

Deactivated Travelers can still sign in to see their own lines, Expenses and Repayments, but get no buttons to add or change anything, as in a preview. A preview also notes that some of the Traveler's Expenses aren't shown: it shows only the ones the Conductor paid or is in.

**Categories** (fixed): Lodging, Flights, Trains, Activities, Food, Other.

## Domain model

- **Trip**: name, dates, Trip Currency, "How to pay me" text
- **Traveler**: a person on a Trip (name, email, active/deactivated); one is the Conductor
- **Stop**: belongs to a Trip; name, arrival and departure dates, Group Details
- **Plan**: belongs to a Trip (its Stop comes from its date); title, date, optional time, place and group note, whether it's Travel
- **Expense**: belongs to a Trip; description, date charged, total, Category, booking reference, private note, last updated, optional link to one Stop or one Plan
- **Share**: what one Traveler owes for one Expense
- **Repayment**: money one Traveler sent another on a Trip, recorded by who received it; amount, date, method, note, last updated
- **Personal Note**: one of a Traveler's notes on the Trip, a Stop or a Plan (any number, shown as a Notes timeline, ADR 0010); text, Private or Shared, when it was written
- **Checklist item**: one of a Traveler's own to-dos on a Trip; text, Private or Shared, ticked or not
- **Group Item**: an item the Conductor puts on everyone's Checklist; text, and which Travelers have ticked it

## Sign-in

- Invite-only: the Conductor adds a Traveler's email; there is no self-signup.
- Cognito's own invite email is suppressed. The Conductor shares the app link in the group chat. The only emails the app sends are sign-in codes.
- Sign-in is a one-time code by email (Cognito passwordless, Essentials plan, sent through SES from the app's domain; see [ADR 0004](docs/adr/0004-cognito-essentials-and-ses-for-email-codes.md)). Sessions last 1 year per device.
- Each stage has a Conductor allow-list (who may create Trips), kept in SSM Parameter Store rather than the repo.

## Look and feel

Chosen in #32 from three prototypes (kept on the `32-prototype-look-and-feel` branch): the **"Boarding pass"** direction with **"Midnight party"** colours. Playful in its picture and its cat, calm where the money is.

- **Layout:** app-like, with a bottom tab bar instead of one long scroll. Everyone gets **Home**, **Itinerary** and **Expenses** tabs, the Conductor included, since they're on the Trip too. Home holds the party cats, the Overview (dates with a countdown, or Today, and the Stops), the Trip's Notes timeline and their Checklist (where the Conductor also adds Group Items). A Traveler's Expenses tab opens on a **People | Expenses** switch (chosen in #155 from three prototypes, kept on the `155-expenses-tab-prototype` branch), with **+ Add an Expense you paid** under both. The Conductor's opens with their Dashboard, then the Expenses. The Conductor also gets **Repayments** and **Trip**, their admin: the roster, How to pay, email forwarding, Edit Trip, Preview as Traveler and the Trip switcher. Travelers don't see the roster (#116). A Stop page shows its Lodging (Group Details), then its Cost, then its Plans, with Personal Notes at the bottom. A preview shows the Traveler's tabs, with the preview banner always visible. A dark header holds the cat logo, the Trip's name and dates, and who's signed in.
- **People:** a two-column grid of cards, each with the person's initial, "You owe Sam" or "Priya owes you", and the amount large (pink when it's owed to you). A person's page repeats the line large on top. Amounts are always positive: the words say which way the money goes.
- **Tickets:** the Conductor's Dashboard totals are a ticket card. The amount is large on top, then a perforated line, then a stub with the figures behind it.
- **Add an Expense:** one step at a time, with Back and "Step 2 of 3", and the amount typed large.
- **Expenses:** Category chips filter the list. With "All", the list is grouped by Category, each heading with its subtotal.
- **Colours:** set once as theme colours in `index.css`, never written into a screen.

  | Name | Colour | Used for |
  |---|---|---|
  | brand | `#1d1442` midnight purple | header, text, selected chips, the how-to-pay card |
  | accent | `#e8338a` party pink | large or decorative bits only: the logo tile, the active tab's bar |
  | accent-text | `#c8216f` deeper pink | the pink behind or as small text (status badge, active tab label) |
  | muted | `#6f6890` | labels and secondary text |
  | bg | `#f1eef8` | page background, behind white cards |
  | line | `#e0daee` | dividers, the ticket's perforation |

  The prototype's lighter pink and grey (`#e8338a` and `#8b84a6`) fall short of the WCAG AA contrast of 4.5:1 for small text, hence accent-text and the darker muted.
- **Type:** system fonts only. Amounts use fixed-width (monospace) figures so columns of numbers line up.
- **Imagery:** one picture, six tabby cats dancing at a beach party, shown as a short banner at the top of the Traveler's Home tab. It's cropped to the cats, shipped as a ~160 KB WebP, and purely decorative (empty `alt`). Nothing is ever written on it, and amounts never sit on any picture. It's AI-generated (Google Gemini) and credited as such in the README.
- **The cat:** the app icon's tabby head is the header logo, on a pink tile, and appears greyed out on empty lists. The app icon and the browser's theme colour follow the palette.

## Architecture (hand-built AWS serverless)

| Layer | Choice |
|---|---|
| Frontend | React (Vite) + Tailwind, phone-first, installable as a PWA (online only, no offline data) |
| Hosting | S3 + CloudFront on a custom domain (bought before any Traveler is invited, so installed PWAs and sessions never break) |
| Auth | Amazon Cognito, invite-only, email one-time codes |
| API | API Gateway (HTTP API) + Lambda (Python; see [ADR 0003](docs/adr/0003-python-backend-and-infra-typescript-frontend.md)) |
| Database | DynamoDB |
| Infra as code | AWS CDK (Python) |
| CI/CD | GitHub Actions: test + deploy on push |
| Guardrails | AWS Budget alerts: the account's existing ~$5 budget (managed outside this repo), plus a $5 budget for Claude's charges alone (`ClaudeBudget` stack); CloudWatch log retention limits |
| Design help | Impeccable skill for UI polish and review |

## Portfolio demo

A **separate demo deployment** from the same CDK code, with fake seed data (Expenses and Repayments; from Release A, Stops and Plans; from Release B, Personal Notes and Checklist items, Private and Shared, from the demo Traveler and others, and Group Items with some ticks; the notes are spread over a few days, and one Stop holds more than 5 so its timeline folds earlier ones away; from ADR 0012, Expenses Travelers paid, such as a dinner the demo Traveler paid and a museum visit another Traveler paid, and a Repayment between two Travelers, so the demo Traveler has lines both ways and one settled up), "Try as Conductor", "Try as Traveler" and "Try as another Traveler" buttons, and a nightly reset. The second demo Traveler is the other side of the demo Traveler's line with them. It never shares a user pool or data with the real deployment.

Every visitor signs in as the same three demo users, so what one visitor writes, the next one sees until the nightly reset deletes everything and writes the seed again. There's no other cleanup.

## Testing

1. **Unit tests** on the money logic: even splits, leftover cents, pair Balances.
2. **API tests** proving a Traveler can't read another Traveler's Shares, Repayments or Balance, or an Expense they have no Share in.
3. **Access tests for Traveler writes** (Release B): every write route against every combination of author, Conductor, other Traveler, deactivated Traveler and preview, for both Private and Shared items, and that a Private item never reaches anyone but its author.
4. **A few Playwright end-to-end tests** on the main paths: the Conductor adds an Expense and records a Repayment; a Traveler sees their line with the Conductor move by exactly that much; a Traveler sees the itinerary; a Traveler writes two notes on a Plan, edits and shares one, ticks a Group Item and shares a Checklist item; the Conductor sees the Shared note, item and tick but not the Private note; then the Traveler deletes the Shared note; a Traveler logs a dinner split with a second Traveler, who sees "You owe …"; the Payer records a Repayment and the line reads "Settled up"; the Conductor doesn't see that dinner.

## Estimated cost

- About **$0–1/month** at this scale (mostly free tiers; Cognito Essentials is free under 10,000 monthly users, see ADR 0004)
- Custom domain: about **$20/year** (domain + Route 53 hosted zone)

## Non-goals (v1)

- Accepting or sending payments in the app
- Debt simplification; logging an Expense someone else paid; confirming or disputing Repayments; reminders that someone owes money; balances across Trips (ADR 0012)
- Travelers adding or editing anything but their own Personal Notes, Checklist items, Expenses they paid and Repayments they received, and their ticks on Group Items; Travelers using Booking Confirmations, the Forwarding Address or Expense Drafts, or linking Expenses to Stops and Plans
- Sharing a note or item with only some people, comments on notes, reminders, and copying someone's Shared Checklist item onto your own list (ADR 0009)
- Travelers adding Stops or Plans; Plans with end times, reminders or a "who's going" list; time zone conversion
- Multiple currencies or exchange-rate tracking
- Co-Conductors
- Receipts, email notifications, due dates, a full audit trail (splitting a dinner by item, optionally from a receipt photo, is a parked spike, #157)
- Trip states such as archived or closed
- CSV import (the first Trip's data is entered by hand) (filling one Expense from a pasted Booking Confirmation is in scope: ADR 0006)
- Offline mode (offline reading of the itinerary is a later ticket), a native iOS/Android app

## Planned next

**Next:** Travelers log what they pay during the Trip (ADR 0012), after refactors #147, #148 and #149.

**Later:** filling a Stop or Plan from a forwarded booking email (extending Expense Drafts, ADR 0007), offline reading of the itinerary, and a spike on splitting a dinner by item, optionally from a receipt photo (#157).
