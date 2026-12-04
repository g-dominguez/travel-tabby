# Travel Tabby: Project Summary

> Draft for discussion. Decisions marked **Decided** are settled; everything under *Open Questions* is up for grilling.

## What it is

Travel Tabby is a small web app for tracking shared group-trip expenses. One person (the **Conductor**) pays for things up front, logs each expense with how it's split, and records repayments as members pay them back. Each member logs in and sees their own tally: what they owe, what they've paid, and what's left.

It replaces two linked Google Sheets: a private one the Conductor maintains and a group-facing one showing each expense and each person's share.

The app **does not** move money. Payments happen outside the app (Venmo, Zelle, cash, etc.). The Conductor records them.

## Why

1. **Real use:** a cleaner, private experience for the group than a shared spreadsheet.
2. **Portfolio:** a public GitHub project showing a full-stack, serverless AWS app built and deployed with infrastructure as code and CI/CD.

## Reusable across trips

The app is generic. Each **trip** is its own named space (e.g. the group-chat nickname for the 2027 Ibiza / Amsterdam / South of France trip), with its own members and expenses. The same app is reused for future trips.

## Users & roles

| Role | Who | Can do |
|---|---|---|
| **Conductor** | The trip organizer (admin) | Create trips, invite members, add/edit expenses and splits, record payments, see everyone's balances |
| **Member** | Everyone else on a trip | See the trip's expense list and their own share of each, and see their own payments and remaining balance |

**Decided:** members see **only their own** paid vs. remaining figures. They never see another member's payments or balance.

## First trip at a glance

- 6 people total (Conductor included)
- **Uneven splits:** e.g. the Conductor and their partner split their flights between them, while everyone else pays for their own flights. Most other expenses are split evenly.

## Core features (v1)

**Conductor**
- Create a trip and invite members by email
- Add an expense: description, date, total, category (optional), and per-member shares (default even split, can be overridden)
- Record a payment from a member: amount, date, method/note
- Dashboard: every member's owed / paid / remaining at a glance
- One-time import of existing data from the Google Sheets (CSV)

**Member**
- Sign in (invite-only)
- **My Balance:** total owed, total paid, remaining, payment history
- **Expenses:** the trip's expense list showing the total and *their* share of each

## Domain model (first pass)

- **Trip**: name, dates, Conductor
- **Member**: a person, with an email/login. Can belong to many trips.
- **TripMember**: a member's participation in a specific trip
- **Expense**: belongs to a trip; description, date, total, paid by the Conductor
- **Share**: what one member owes for one expense
- **Payment**: a member's repayment to the Conductor on a trip

**Balance** for a member on a trip = sum of their Shares − sum of their Payments.

Money is stored as integer cents (minor units) to avoid floating-point rounding errors.

## Architecture (Route B: hand-built AWS serverless)

| Layer | Choice |
|---|---|
| Frontend | React (Vite) + Tailwind, responsive / phone-first, installable as a PWA ("Add to Home Screen") |
| Hosting | S3 + CloudFront |
| Auth | Amazon Cognito, invite-only (Conductor adds emails; no self-signup) |
| API | API Gateway (HTTP API) + Lambda (TypeScript) |
| Database | DynamoDB |
| Infra as code | AWS CDK (TypeScript) |
| CI/CD | GitHub Actions: test + deploy on push |
| Guardrails | AWS Budget alert (~$5), CloudWatch log retention limits |
| Design help | Impeccable skill for UI polish and review |

**Security principle:** "members only see their own data" is enforced in the API (based on the logged-in user's identity), not just hidden in the UI.

## Estimated cost

- About **$0–1/month** at this scale (mostly free tiers)
- Optional custom domain: about **$20/year** (domain + Route 53 hosted zone)

## Non-goals (v1)

- Accepting or sending payments in the app
- A native iOS/Android app
- Members adding or editing expenses
- Splitting between members (all debts are owed to the Conductor)

## Open questions

1. **Currency:** the trip is in Europe. Are expenses logged in EUR, USD, or both? If both, whose exchange rate, and when is it locked in?
2. **Expense visibility:** should members see the full expense list, including other people's share amounts, or only the total and their own share?
3. **Uneven splits UX:** split by fixed amounts, by percentages, by "who's included," or a mix?
4. **Rounding:** when a total doesn't divide evenly (e.g. €100 / 6), who absorbs the extra cent?
5. **Edits & history:** if the Conductor edits or deletes an expense after people have seen it, should there be an audit trail or "last changed" note?
6. **Due dates:** do payments have deadlines (e.g. deposit due by X)? Should members see what's due next?
7. **Receipts:** attach receipts or booking confirmations to expenses?
8. **Notifications:** email members when a new expense is added or a payment is recorded?
9. **Trip lifecycle:** what happens when a trip is fully paid? Archive it, make it read-only, keep it visible?
10. **Multiple Conductors:** could a future trip have a different or co-organizer?
11. **Login method:** email one-time code, Google sign-in, or password?
12. **Custom domain:** worth the ~$20/year, or is the default CloudFront URL fine?
13. **Portfolio presentation:** public repo with a demo mode / seed data so employers can try it without seeing real trip data?
14. **Testing:** what level of tests (unit, API integration, end-to-end) is worth showing off?
