# Travelers are found by verified email, in one table with an email index

A signed-in person reaches their Trips through their **email**, not their Cognito user ID. The Conductor adds a Traveler by name and email before that person has ever signed in, so the email is the only thing both sides know. Only an email Cognito has **verified** counts: a token whose email is unverified sees no Trips at all, because otherwise someone could set their own email attribute to a Traveler's and read that Trip.

All data lives in one DynamoDB table. A Trip and everything in it share one partition (`pk = TRIP#<id>`), so one strongly consistent query loads it, and the access check (is this email a Traveler here?) reads the same items. Each Traveler item also carries `gsi1pk = EMAIL#<email>` and `gsi1sk = <Trip created at>#<Trip id>`, so the `ByEmail` index lists a person's Trips newest first. The index stores keys only; the API then fetches those Trips by key.

We considered a separate "membership" item per person and Trip, written in the same transaction as the Traveler. It would be strongly consistent, but it duplicates every Traveler and must be kept in step by hand. An index is maintained by DynamoDB and is cheap at this size. Its one cost is that it's **eventually consistent**: a Trip can take a moment to appear in a list right after it's created. The app never relies on that, because creating a Trip returns the Trip and the app opens it directly.

**Consequences**

- If a Traveler's email ever needs to change, it's an edit to their Traveler item (the index follows). There's no Cognito user ID to keep in sync.
- A person who isn't on a Trip gets the same not-found as for a Trip that doesn't exist. Trip IDs are random, so one Trip's ID says nothing about another's.
