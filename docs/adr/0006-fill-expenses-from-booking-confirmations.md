# Fill Expenses from pasted Booking Confirmations, with Claude on Bedrock

Typing Expenses in by hand caused a real mistake: one Traveler was shown $20 more than she owed. We're bringing one AI feature into scope. The Conductor pastes a Booking Confirmation into the Add Expense form, a single model call pulls out the description, date charged, total, currency, Category, booking reference and party size, and the form is filled in for the Conductor to check. Nothing is saved until the Conductor presses Save. This doesn't reverse the "Receipts" or "CSV import" non-goals. The pasted text is never stored, and it's one Expense at a time.

**How it's built**

- One model call, with no tools and no agent loop. The model gets only the pasted text: no Traveler names, emails or amounts. It returns a fixed shape, and plain Python checks it (total is whole cents, Category is one of the five, date parses). A value that fails a check comes back blank and flagged. It is never guessed.
- That's the prompt-injection boundary: whatever the email says, the worst outcome is a wrong value in a form a person reviews.
- A currency that isn't the Trip Currency is flagged, never converted (ADR 0001).
- The model doesn't decide who splits an Expense. The form keeps today's behavior (everyone ticked, untick who isn't in). A party size in the email ("reservation for 6") only adds a warning when it doesn't match the number ticked.
- Extraction fills only empty fields. Where it disagrees with something already typed, it shows a hint and doesn't overwrite.

**Why Bedrock, not the Anthropic API or a personal Claude subscription**

A personal Claude subscription gives no API key and isn't meant to be wired into an app. The Anthropic API and Bedrock charge about the same per token for these models. We chose Bedrock because the Lambda's IAM role is allowed to call one model and there's no API key to store or rotate. Spend also stays on the existing AWS bill. Model: **Claude Haiku 4.5**, called through the `us.anthropic.claude-haiku-4-5-20251001-v1:0` inference profile. We meant to use Haiku 5.5, but this account is blocked from every Claude 5.x model on Bedrock: the call fails with *"not available for this account… contact AWS Sales"*, and the account's quotas for those models are 0. AWS describes this as an account-level restriction that only AWS Sales can lift ([troubleshooting article](https://repost.aws/knowledge-center/bedrock-invokemodel-api-error)), and others report waits of over a month for small, new accounts. Haiku 4.5 has non-zero quotas and answered in the Bedrock playground on 2026-12-13. Pulling fields out of one email is an easy task, and the eval set decides whether 4.5 is good enough. The model ID lives in one place, so moving to Haiku 5.5 (if Sales lifts the block) or to the Anthropic API is a one-line change plus a re-run of the eval.

**Cost** (checked 2026-12-13 on [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)): Haiku 4.5 is $1.10 per million input tokens and $5.50 per million output tokens through a US inference profile. One paste is about 4,000 tokens in and 300 out, so about $0.006, or $6 per 1,000 pastes. Guardrails: pasted text is capped at about 20,000 characters, each Trip can make 30 extractions a day, and an AWS Budget alert fires at $5 a month.

**The public demo** lets visitors paste their own confirmation, and also offers a few sample confirmations for visitors with none to paste. We first planned samples only, with no text box (changed 2026-12-13): pasting a real email is the more convincing demo, and hiding the box wouldn't have bounded cost anyway, because the samples call the real model too. A per-Trip limit can't cap the demo either: every visitor signs in as the same demo Conductor, who can create new Trips. So the whole demo stage gets 10 model calls a day, shared by every visitor and every Trip. That puts the worst case at about $0.008 a call (a full 20,000-character paste), or about $2.50 in a month of maxed-out days. The demo's nightly reset keeps that count, so it can't double the day's cap.

**Considered and not chosen (for now)**

- **Gmail access (OAuth):** the app would hold a token that can read the whole inbox, and Gmail read access is a Google "restricted" scope with a heavy review for production use.
- **A per-Trip forwarding address** (SES receiving, saved drafts to review): it may come later as its own decision, once pasting has been used on a real Trip. It would add an Expense Draft concept and inbound email infrastructure. Decided in ADR 0007.
- **A chat box for Travelers over Trip data:** it puts the rule that a Traveler never sees another Traveler's money at risk, for little value.

**Consequences**

- An eval set of about 15 synthetic Booking Confirmations (no real personal data) lives in `api/tests/fixtures/confirmations/`. The bar is "never confidently wrong": every field is either right or blank and flagged. `make eval` calls the real model and runs by hand. Ordinary tests use a fake model.
- Extraction is the go/no-go gate. If it can't meet the bar, the form work isn't built.

**Later note (ADR 0012):** Travelers can now log Expenses, but pasting and forwarding Booking Confirmations stays with the Conductor, and the "Receipts" non-goal still holds. Splitting a dinner by item, optionally filled in from a receipt photo, is parked as spike #157.
