# Travel Tabby 🐱🧳

A phone-first web app for the person who books a group trip on their own card and then has to track who owes what, with a simple itinerary beside the money: where the group is staying, and what's on each day. Each Traveler also keeps their own notes and checklist for the Trip. The Conductor can also open Travel Scout, an AI agent that hunts for flight deals on its own, without leaving the app.

**[Try the demo →](https://demo.travel-tabby.com)** Tap "Try as Conductor" or "Try as Traveler", or "Try as another Traveler" to see the other side of what two Travelers owe each other. You don't need an account or an email, and the demo resets every night. Every visitor signs in as the same three people, so anything you write there (notes, checklist items, Expenses) is seen by the next visitor until it's cleared in the nightly reset. As the Conductor, the Scout switch in the header opens sample Travel Scout Briefs.

<p>
  <img src="docs/screenshots/conductor-dashboard.png" width="200" alt="The top of the Conductor's Expenses: what's outstanding, and each Traveler's Shares, Repayments, Balance and status">
  <img src="docs/screenshots/conductor-expenses.png" width="200" alt="The Conductor's Expenses: every booking, with every Traveler's Share">
  <img src="docs/screenshots/scout-briefs.png" width="200" alt="Travel Scout in the demo: a Sample data note, the New Brief box turned off, and the sample Briefs with their status">
  <img src="docs/screenshots/scout-proposals.png" width="200" alt="A sample Brief's Proposals: the Fewest points and Least cash Picks, one landing in Porto with a train on to Lisbon">
  <img src="docs/screenshots/traveler-home.png" width="200" alt="A Traveler's Home: the party cats, the countdown to the Trip and its Stops">
  <img src="docs/screenshots/traveler-itinerary.png" width="200" alt="The Itinerary: each Stop with its Plans by day, and Travel between Stops">
  <img src="docs/screenshots/traveler-stop.png" width="200" alt="A Stop page: the lodging, address, check-in times and Wi-Fi, with a button to copy the password">
  <img src="docs/screenshots/traveler-notes.png" width="200" alt="Further down the Stop page, its Notes timeline: notes from several Travelers grouped by day, one of the Traveler's own marked Private, and a button to show earlier notes">
  <img src="docs/screenshots/traveler-checklist.png" width="200" alt="Further down a Traveler's Home: their Checklist, with the Group Items and their own Private and Shared items">
  <img src="docs/screenshots/traveler-people.png" width="200" alt="A Traveler's Expenses tab on People: a card for each person they owe or who owes them, and who they're settled up with">
  <img src="docs/screenshots/traveler-expenses.png" width="200" alt="A Traveler's Expenses view: a dinner they paid with everyone's Share and their private note, among Expenses others paid with only their own Share">
</p>

*Left to right: the Conductor's Expenses tab (the Trip's totals, then every booking), Travel Scout behind the Trips | Scout switch (the demo's sample Briefs, and a Brief's Proposals), then a Traveler's Home, the Itinerary, a Stop page and its Notes timeline, their Checklist further down Home, then their Expenses tab: who they owe and who owes them, and the Expenses they paid or are in. A Traveler sees only the Expenses they're part of, and only their own Share of each unless they paid it.*

## The problem

The **Conductor** of a group trip books the lodging, flights and trains ahead of time, then has to track what each **Traveler** owes and has paid back. This used to live in two linked Google Sheets: a private master tracker and a sheet the group could see. Keeping them in sync was manual. Even splits drifted by a cent or two, totals and per-person rows disagreed, and bookings that belonged to one person had to be hidden from the shared sheet by hand.

Travel Tabby replaces both. The Conductor logs each **Expense** and how it's split into **Shares**, by hand or filled in from the booking's confirmation email. On the Trip, any Traveler logs what they paid too, like the group dinner on their card, and picks who it's split with. Whoever received money records the **Repayment** when someone pays them back by Venmo, Zelle or cash. The app never moves money. Each Traveler signs in with a one-time email code and sees only their own **Balance** with each person. Terms in bold are defined in the [glossary](GLOSSARY.md).

## Features

- **Trips** with their own Travelers, Expenses and Repayments. One person can be on many Trips with one login.
- **Exact splits.** An even split of $1,000.00 six ways gives each Traveler $166.66 and the Conductor $166.70, so the Shares always add up to the total. Custom amounts are checked against the total too.
- **Fill an Expense from the booking email.** Paste a Booking Confirmation into the Add Expense form, and Claude (on Amazon Bedrock) fills in the description, date charged, total, Category and booking reference. Each value shows the line of the email it came from. Anything it isn't sure of is left blank and flagged, never guessed, and nothing is saved until the Conductor checks the form and presses Save.
- **Or forward it.** Each Trip can have a private Forwarding Address. A confirmation the Conductor forwards there becomes an **Expense Draft** waiting on the Expenses tab: "N drafts to review". A draft opens in the same form with nobody ticked, so the Conductor chooses who's splitting it, and it warns when the booking reference matches something already on the Trip.
- **An itinerary everyone can read.** The Conductor lays out the Trip as **Stops** (a place, with arrival and departure dates) and **Plans** (a title and a date, with an optional time, place and note). Flights and trains are Travel, drawn between two Stops. Each Stop has **Group Details**: lodging, address, check-in and check-out times, and Wi-Fi, with the address opening a map and the password copied with a tap. Times are shown as printed on the ticket, with no time zones to convert. Travelers read it but can't change it. Home counts down to the Trip, and once it starts shows where the group is and what's on today.
- **Bookings linked to the plan.** An Expense can link to the Stop it pays for (the apartment) or a Plan (the boat tour). Everyone sees every Plan, but only Travelers with a Share see its price.
- **Notes and checklists of your own.** Every Traveler, the Conductor included, can write any number of **Personal Notes** on the Trip, on each Stop and on each Plan (their own flight's booking reference, say), and keep a **Checklist** of things to do before the Trip. Each note and item is **Private**, seen only by its author, or **Shared** with the whole Trip under the author's name. Each place shows its notes as one **Notes timeline**: everyone's Shared notes and your own Private ones, oldest first and grouped by day, with only the 5 most recent showing until you ask for earlier ones. The Conductor can add **Group Items** ("Passport valid 6+ months") that go on everyone's Checklist. Each person ticks their own copy, and the Conductor sees who hasn't yet.
- **Balances that can't drift.** Each pair of Travelers has one netted Balance ("You owe Sam $28"), calculated from the Shares and Repayments every time, never stored.
- **Private by design.** A Traveler never sees anyone else's Shares, Repayments or Balance, Expenses they aren't part of, or the Conductor's private notes. A Private Personal Note or Checklist item is seen by nobody but its author, the Conductor included.
- **Preview as Traveler.** The Conductor can see the app as any Traveler will before inviting them, read-only, without that Traveler's Private notes and items.
- **Invite-only, passwordless sign-in.** The Conductor adds Travelers by email, and Travelers sign in with an emailed code. A device stays signed in for a year.
- **Installable** on a phone's home screen.
- **Travel Scout, an AI agent for the Conductor.** Travel Scout ([its own repository](https://github.com/g-dominguez/travel-scout)) is an agent built on Claude (on Amazon Bedrock) that hunts for flight deals on its own. The Conductor describes the trip in a chat ("six of us, Nice to LA by July 19, premium economy"), and Scout asks questions until the request is exact, then writes it up as a **Brief**. Once the Conductor approves it, Scout picks its own award-seat searches each day and runs them against seats.aero. It prices the flight, train or hotel night needed to reach each seat, and emails **Proposals** the Conductor can forward to the group. It can watch cash fares too. The model reads and suggests, and plain code checks everything it picks. Scout never books anything or moves points. A Conductor on Scout's allow-list reaches it from a Trips | Scout switch in the header, with the same sign-in as the rest of the app. Travelers never see it. The demo shows sample Briefs: the real Scout runs on live daily search limits, so the demo's Briefs, flights and prices are made up and bundled with the app, and nothing there calls Scout.
- **A public demo** that's completely separate from the real app, with made-up data that resets nightly. It offers sample confirmations to paste. Forwarding works only in the real app. Its Travel Scout is a read-only sample.

## Architecture

Serverless on AWS, defined in code with the AWS CDK and deployed as two identical stages, **prod** and **demo**, that differ only in configuration.

```mermaid
flowchart LR
    Browser["Phone or browser<br/>(React app)"] -->|"sign in: email code"| Cognito["Amazon Cognito<br/>user pool"]
    Cognito -.->|codes sent via| SES["Amazon SES"]
    Browser -->|"https://travel-tabby.com"| CF["Amazon CloudFront<br/>(Route 53 + ACM certificate)"]
    CF -->|"/ (the app)"| S3["Amazon S3<br/>(private bucket)"]
    CF -->|"/api/*"| APIGW["API Gateway<br/>checks the sign-in token"]
    APIGW --> Lambda["AWS Lambda<br/>(Python API)"]
    Lambda --> DDB["Amazon DynamoDB<br/>(one table)"]
    Lambda -->|"read a pasted confirmation"| Bedrock["Amazon Bedrock<br/>(Claude)"]
    Mail["Forwarded email"] -->|"in.travel-tabby.com"| SESIn["Amazon SES<br/>receiving"]
    SESIn -->|"saves the email"| Inbox["Amazon S3<br/>(inbox, kept 1 day)"]
    SESIn -->|"then calls"| MailFn["AWS Lambda<br/>(email to draft)"]
    MailFn --> Inbox
    MailFn --> Bedrock
    MailFn -->|"Expense Draft"| DDB
    Browser -.->|"Scout tab (allow-listed Conductor)"| Scout["Travel Scout's API<br/>(its own stack and repo)"]
    Scout -.->|"trusts prod sign-ins"| Cognito
```

- **One address for the site and the API.** CloudFront sends `/api/*` to API Gateway and everything else to S3, so the browser never makes cross-origin requests (no CORS) and the app needs no API URL baked in.
- **Two checks on every request.** API Gateway verifies each request's Cognito sign-in token before any code runs. The API then decides what that person may see, from the identity in the token.
- **Forwarded email has its own path.** SES receives it, saves it to S3 and calls a separate function, which turns it into an Expense Draft and then deletes the email. Receiving is one stack for the whole account, and it serves prod only.
- **Travel Scout is a neighbor, not a part** ([ADR 0011](docs/adr/0011-travel-scout-as-a-conductor-tab.md)). Its screens ship with this web app, but they call Scout's own API, in Scout's own stack, with the signed-in person's token. Scout accepts prod's sign-ins by reading the user pool's ID from a parameter this stage publishes. This app's API never calls Scout, and Scout can't read this app's table.
- **The demo is a separate copy** with its own user pool, table and subdomain (`demo.travel-tabby.com`), so a visitor can never reach real data.

**Stack:** React 19, Vite and Tailwind (TypeScript) · Python 3.13 on Lambda · DynamoDB · Claude (Haiku 4.5) on Amazon Bedrock · Cognito with SES · SES email receiving · API Gateway (HTTP API) · S3 and CloudFront · Route 53 and ACM · AWS CDK (Python) · GitHub Actions · Vitest, pytest and Playwright

## Design highlights

- **Privacy enforced by the API, not hidden in the UI.** Every request goes through an access module that works out who's asking and as whom. A Traveler's view of an Expense is a separate response shape, with every field listed by hand, and it has no field for other people's Shares or the private note. Leaking them would mean adding a field, not forgetting to hide one. Asking about a Trip you're not on returns "not found", so the API doesn't even reveal that the Trip exists.
- **Preview uses the real rules.** "Preview as Traveler" runs the same code path as that Traveler's own requests, with every write refused, so what the Conductor previews is what the Traveler gets, minus the Traveler's Private notes and items.
- **Private means private, even from the Conductor** ([ADR 0009](docs/adr/0009-travelers-write-personal-notes-and-checklists.md)). The API sends a Private note or item to its author and nobody else, so no browser bug or curious look at the network traffic can reveal one. Saving your own note, item or tick checks, in the same DynamoDB transaction, that you're still an active Traveler on the Trip, so someone deactivated mid-request changes nothing. Each note is stored under what it's on and its own ID, with the time it was written, which orders the timeline ([ADR 0010](docs/adr/0010-personal-notes-become-a-timeline.md)). Since a Stop or Plan can hold any number of notes, deleting one removes it first and sweeps up its notes after, and saving a note checks in the same write that its Stop or Plan is still there.
- **Money in whole cents.** All money logic lives in one pure module (`api/src/travel_tabby_api/money.py`) and works in integer cents, so there's no floating-point rounding. Each Trip has one currency ([ADR 0001](docs/adr/0001-one-currency-per-trip.md)).
- **One DynamoDB table.** A Trip with everything in it is one query. An email index finds a person's Trips and recognizes someone added to a second Trip ([ADR 0005](docs/adr/0005-travelers-found-by-verified-email-single-table.md)). An Expense stores its Shares inside it, so the two are always saved together.
- **The AI proposes, the Conductor decides** ([ADR 0006](docs/adr/0006-fill-expenses-from-booking-confirmations.md)). The model gets only the email's text, has no tools, and can't save anything. Plain Python checks every value it returns. A value whose quoted source line isn't really in the email, or that fails a check, comes back blank and flagged rather than repaired. So even an email written to trick the model can do no more than put a wrong value in a form the Conductor reviews. A set of sample confirmations is used to score the real model field by field (`make eval`).
- **Only the Conductor can forward** ([ADR 0007](docs/adr/0007-forward-booking-emails-as-expense-drafts.md)). An email is accepted only if it was sent to a Trip's current Forwarding Address, its From: is that Trip's Conductor, and it passed DMARC and the spam and virus checks. Anything else is dropped without a reply. A draft holds only the values read from the email, never the email itself, and is deleted after 30 days if nobody reviews it.
- **A draft can't be saved twice.** Saving adds the Expense and deletes the draft in one DynamoDB transaction, which goes through only if the draft is still there. A double tap, or a second tab, can't record the same charge twice.
- **The flight agent is kept away from the money** ([ADR 0011](docs/adr/0011-travel-scout-as-a-conductor-tab.md)). Travel Scout's agent runs in its own stack, under its own permissions and spending cap, with no access to Trips, Expenses or Travelers. Scout keeps its own allow-list, so the app doesn't guess who may use it: for a Conductor it asks Scout once, and shows the switch only if Scout says yes. Everything Scout sends is shown as plain text, never as HTML, and a link becomes tappable only if it's an `https` address, because some of what Scout shows comes from web pages.
- **No stored AWS keys.** GitHub Actions deploys through OpenID Connect: each run gets short-lived credentials for a role that only trusts runs on `main` of this repository.
- **Cheap to run.** Everything is pay-per-use, with log retention limits and a budget alert. It costs about $0.50 a month for the DNS hosted zone, plus a fraction of a cent for each confirmation Claude reads. Those reads are capped at 30 a day per Trip, with a lower daily cap for the whole demo, and a separate budget emails an alert if Claude ever costs more than $5 a month.

## Testing

- **API:** the handlers run in-process against DynamoDB Local, with each request carrying already-verified sign-in claims, which is exactly what the code receives in production. The tests cover the money rules and every access rule, for example that a Traveler can't read another Traveler's Balance or an Expense they're not in. Each route where a Traveler writes is tested for the author, the Conductor, another Traveler, a deactivated Traveler and a preview, with both Private and Shared items. Money, access and privacy rules were built test-first.
- **Infrastructure:** CDK assertion tests check the synthesized templates. For example, the prod table is protected and backed up, API routes need a token, the demo is prod plus only its demo extras, and browsers cache files correctly.
- **Frontend:** Vitest and Testing Library tests drive the React app the way a person would use it. The money screens get an in-memory Trip client that stores records but works nothing out: each test seeds the figures the API would answer ([ADR 0013](docs/adr/0013-web-tests-use-an-in-memory-trip-client.md)). One test checks what the real client sends for every API route. For Travel Scout, they check who gets the switch (a Traveler and a Conductor Scout turns away never do, and nothing calls Scout for them), that the demo Conductor gets a sample Scout that never sends a request and can't start or change a Brief, that HTML in a reply shows as plain text, and that only `https` links can be tapped.
- **The model:** tests use a fake model, so they're free and repeatable. The real one is scored by hand with `make eval` against sample confirmations, never in CI.
- **Smoke tests:** after every deploy, Playwright signs in to the live demo on a phone-sized screen. The Conductor adds an Expense and a Repayment, and the Traveler checks that their line with the Conductor moved by exactly that much. The Traveler also opens a Stop on the Itinerary and reads its Group Details. Then the Traveler writes two notes on a Plan and sees both in its timeline, edits and shares one, ticks a Group Item and shares a Checklist item. The Conductor sees the Shared note, the Shared item and the tick but not the Private note, and the Traveler deletes the Shared note. The Traveler logs a dinner split with a second Traveler, who sees "You owe Jamie"; the Traveler records their Repayment and the line reads "Settled up", and the Conductor never sees the dinner. The Conductor also opens the sample Travel Scout and reads a Brief's Proposals. Each test deletes what it wrote.

Every push runs the tests. Every push to `main` also deploys both stages and then runs the smoke tests.

## Running it locally

You need [uv](https://docs.astral.sh/uv/), Node.js, and Docker (for example [Colima](https://github.com/abiosoft/colima): `colima start`).

```sh
make install   # Python and npm dependencies
make test      # all tests; starts DynamoDB Local in Docker for the API tests
make synth     # build the frontend and synthesize the CloudFormation templates
```

```
api/     the API and the email-to-draft function: money, access and extraction rules (Python)
infra/   the AWS CDK app: prod and demo stages, email receiving, Claude budget, GitHub deploy role (Python)
web/     the React app (TypeScript, Vite, Tailwind), plus the Playwright smoke tests
docs/    design decisions (adr/), operations, screenshots
```

Deploying your own copy, sign-in setup, and looking after the demo: see [docs/operations.md](docs/operations.md).

## Design docs

- [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md): the agreed design, with roles, money rules and scope.
- [GLOSSARY.md](GLOSSARY.md): the domain language (Conductor, Traveler, Share, Balance and so on), used the same way in the code, UI and docs.
- Architecture decision records:
  1. [One currency per Trip](docs/adr/0001-one-currency-per-trip.md)
  2. [Pre-trip scope: the Conductor fronts every Expense](docs/adr/0002-pre-trip-scope-conductor-fronts-everything.md)
  3. [Python for the API and infrastructure, TypeScript only for the frontend](docs/adr/0003-python-backend-and-infra-typescript-frontend.md)
  4. [Email sign-in codes: Cognito Essentials, sent through our own SES domain](docs/adr/0004-cognito-essentials-and-ses-for-email-codes.md)
  5. [Travelers are found by verified email, in one table with an email index](docs/adr/0005-travelers-found-by-verified-email-single-table.md)
  6. [Fill Expenses from pasted Booking Confirmations, with Claude on Bedrock](docs/adr/0006-fill-expenses-from-booking-confirmations.md)
  7. [Forward booking emails to a Trip as Expense Drafts](docs/adr/0007-forward-booking-emails-as-expense-drafts.md)
  8. [A simple travel app, planned by the Conductor](docs/adr/0008-a-simple-travel-app-with-the-conductor-as-planner.md)
  9. [Travelers write their own Personal Notes and Checklists](docs/adr/0009-travelers-write-personal-notes-and-checklists.md)
  10. [Personal Notes become a timeline](docs/adr/0010-personal-notes-become-a-timeline.md)
  11. [Travel Scout as a Conductor tab](docs/adr/0011-travel-scout-as-a-conductor-tab.md)

## Credits

The party-cats picture on the Balance screen (`web/src/assets/party-cats.webp`) is AI-generated, made with Google Gemini.
