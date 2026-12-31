# Travel Scout as a Conductor tab

The Conductor also runs Travel Scout, a separate agent that searches award flights (its own repo, g-dominguez/travel-scout). They plan the Trip here and want to reach Scout without leaving the app or signing in again. So Scout gets a tab in Travel Tabby, shown only to a Conductor whose email is on Scout's allow-list. The tab's screens live in this repo's web app and call Scout's own API. Scout signs people in with this stage's user pool. Its agent, data and spend stay in Scout's stack. This repo's API never calls Scout, and Scout can't read this app's table.

Decided in a conversation on 2026-12-31. Scout's side is its ADR 0005.

**Why this doesn't break ADR 0006 or ADR 0008**

- **ADR 0006** limits *this app's* API to one model call with no tools. Scout's agent loop runs in Scout's stack, under its own IAM role and its own spend cap, with no access to Trips, Expenses or Travelers. What crosses into this app is Scout's replies on a screen, shown as plain text, never as HTML.
- **ADR 0008** keeps the app simple for Travelers. They never see the tab. Only an allow-listed Conductor does.

**Considered options**

- **Scout as its own page, opened from a tab here** (at `/scout/` or on a subdomain). Less work in this repo, but you'd jump out of the app's layout and back, and on a subdomain you'd sign in twice. Rejected for the feel.
- **Building Scout's agent into this app's API.** That's the agent next to the group's money data, which ADR 0006 rules out.

**Consequences**

- **The prod pool gets a second user.** Scout trusts this stage's prod pool and app client, read from SSM parameters this stage writes. Renaming or replacing the pool or client breaks Scout's sign-in. The demo pool is never trusted.
- **The tab is hidden in the demo.** The demo has no Scout allow-list, so nobody there sees it. A read-only demo with made-up Briefs and Proposals is possible later. Scout's live data can't be shown publicly under seats.aero's terms.
- **A Planner is a Conductor here.** Scout calls the person who uses it the Planner. In this app that's a Conductor on Scout's allow-list.
- **Scout's screens ship with this app.** A change to them is a change and a deploy here, following this repo's look and feel.
- **A handoff comes later.** Scout's planned link is a Proposal drafted as a Travel Plan (and its Expense) on the Trip, reviewed by the Conductor before saving, like Expense Drafts (ADR 0007). It's its own decision when it's built.

**Not decided yet**

- Where the tab sits: in each Trip's tab bar, or beside the Trip switcher, since a Brief doesn't have to belong to a Trip.
- Whether a family member who isn't a Conductor can see the tab. That waits on Scout's check of seats.aero's terms.
