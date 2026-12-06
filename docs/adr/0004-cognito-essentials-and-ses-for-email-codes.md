# Email sign-in codes: Cognito Essentials, sent through our own SES domain

Sign-in is a one-time code by email (Cognito's passwordless `EMAIL_OTP`). Cognito offers this only on its **Essentials** (or Plus) feature plan, and only when the user pool sends email through an **Amazon SES identity we own**; Cognito's built-in email can't send these codes. Each stage sends from its own host, verified with DKIM records in the app's Route 53 hosted zone: prod from `no-reply@<domain>`, demo from `no-reply@demo.<domain>`. So the custom domain (#16) has to exist before sign-in can deploy. We considered sending from the owner's Gmail address as a stopgap, but chose to wait for the domain rather than ship a sender we'd have to replace before inviting anyone.

**Cost, checked 2026-12-05** against [Amazon Cognito pricing](https://aws.amazon.com/cognito/pricing/) and the [Cognito email settings docs](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html): Essentials is free for the first 10,000 monthly active users per account, then $0.015 per user. With about 6 Travelers per Trip plus a demo, that's **$0**. SES charges per email sent ([SES pricing](https://aws.amazon.com/ses/pricing/)); at a few sign-in codes a month that rounds to $0. The domain itself is the only real cost (see PROJECT_SUMMARY.md).

**Consequences**

- A new SES account is in the *sandbox*: it only delivers to addresses verified in SES. Before any Traveler is invited, request SES production access (or verify each recipient).
- When an email isn't in the pool, Cognito doesn't return an error. It answers with a made-up challenge (`PreventUserExistenceErrors`), and the app shows the same "If this email is on a Trip, we've emailed it a code" message either way. Someone calling Cognito's API directly could still tell real and unknown emails apart over repeated tries, because the made-up challenge type varies. That's a Cognito limitation we accept: the people list is small and the codes still go only to the real owner of the email.
- Cognito requires `PASSWORD` in the allowed sign-in factors. Nobody is given a password (users are created without one), so email codes are the only way in.
