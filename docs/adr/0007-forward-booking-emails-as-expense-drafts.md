# Forward booking emails to a Trip as Expense Drafts

Paste (ADR 0006) was used on a real Trip on 2026-12-14: an airline email for checked bags, copied with select-all. Everything came out right except the date, which the email didn't have and which came back blank and flagged. The Conductor forwards each confirmation as it arrives and never batches them. So we're adding a second way in: each Trip can have a **Forwarding Address**, and an email sent there becomes an **Expense Draft** for the Conductor to review. Extraction is the same code as paste. Forwarding only adds a new way for text to arrive. We decided this on one real paste of one kind of email, so hotels, Airbnb and activities are untested.

**Kept small**

- **Prod only.** The demo doesn't receive email: its Conductor has no inbox, so the sender check could never pass.
- **One draft per email, body only.** Attachments (PDFs) are ignored. An email whose body yields nothing still makes a draft that says "Couldn't read this email".
- **No new model behavior.** The model sees the forwarded text, including the original's `Date:` line in the forwarded block, and reads a date from it like any other field. Code never fills a date from the email's own headers: a guessed date would break ADR 0006's "never confidently wrong" rule.

**Who can send to it**

- A Trip has no Forwarding Address until the Conductor turns forwarding on. The address is `trip-` plus 8 random characters (lowercase letters and digits, minus look-alikes such as `0`/`o` and `1`/`l`) at `in.travel-tabby.com`, made with Python's `secrets`. That's about 1.1 trillion possible addresses. The randomness isn't the lock: it only keeps strangers from reaching the real check, and a leaked address can be replaced. "New address" retires the old one at once, with no grace period.
- An email is accepted only if all of these hold: it was sent to a Trip's current address (SES's envelope `recipients`, not the `To:` header), the `From:` address is that Trip's Conductor's email (ignoring capitals), SES's `dmarcVerdict` is `PASS`, and the spam and virus verdicts pass. A DKIM pass alone isn't enough, because DKIM can pass for a domain that doesn't match `From:`. A Conductor who forwards from a second address, or whose provider doesn't publish DMARC, can't use forwarding. We accept that for now.
- Rejected email is dropped silently and logged with the reason only, never the content. Replying would mostly email strangers whose addresses were forged, the same risk #43 closed for the demo.

**What's kept, and for how long**

- SES writes the raw email to S3. It's deleted as soon as it's processed, and an S3 lifecycle rule deletes anything left after 1 day.
- An Expense Draft holds only the extracted fields (with their flags and source lines), the email's subject and when it arrived. It doesn't hold the email. Only the Conductor sees it. Save turns it into an Expense, Discard deletes it, and an untouched draft is deleted after 30 days.
- Each forward counts toward the same 30-a-day extraction limit as paste. Over the limit, the draft is still made, with every field blank and flagged, so nothing is lost.

**Reviewing a draft**

The Expenses tab shows the Conductor "N drafts to review". A draft opens in the existing Add Expense form, filled in the same way paste fills it, but **nobody is ticked**: the Conductor ticks who's in, or presses "Tick everyone". Paste keeps "everyone ticked", because there the Conductor is filling the form in right then. A draft is reviewed later and with less attention, and splitting an Expense among the wrong people is the mistake this whole feature exists to prevent. When a draft's booking reference matches an existing Expense or another draft, it shows a warning and never blocks, because one booking can produce two charges (a deposit, then the balance).

**How it's built**

SES receiving in `us-east-1`, using **classic receipt rules**. SES's newer Mail Manager needs an open ingress endpoint to receive at an MX record, and that costs $50 a month on this account's plan. Classic receiving is listed at $0.10 per 1,000 emails ([SES pricing](https://aws.amazon.com/ses/pricing/), checked 2026-12-14). An account can have only one active receipt rule set per region, so receiving is one shared stack, not one per stage. CloudFormation can create a rule set but not switch it on, so the stack needs its own step for that. SES retries a failed Lambda, so the draft's ID comes from SES's message ID, and a retry can't make a second draft.

**Considered and not chosen**

- **One shared address, matched by sender:** a Conductor can run several Trips, so the app would have to guess or ask which one.
- **Everyone ticked on a draft, like paste:** see above.
- **Replying to rejected senders:** see above.
- **Gmail access (OAuth):** still rejected, for the reasons in ADR 0006.
