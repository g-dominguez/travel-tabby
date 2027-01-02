# Web tests use an in-memory Trip client that stores data but computes nothing

The web app reaches the API through one typed client, `web/src/tripApi.ts`. It has one function per route in `handler.py`'s `ROUTES`, named after the route's handler. Screens take the client as a prop (`api`) and never build an `/api/...` path. Tests use a second implementation of the same functions, `web/src/test/memoryTripApi.ts`, which keeps a Trip's records in arrays. It only stores them and works nothing out. Adds, edits, deletes and lists work on the arrays. Anything the API works out, such as a Balance, a Traveler's lines, the Dashboard, a Traveler's Category totals or the Shares an even split gives, is whatever the test seeded, and it stays as seeded after a write. A test that expects new figures after a write seeds them.

Decided in the grilling session for #164 on 2027-01-01, as candidate 3 of the architecture review.

**Why it computes nothing**

Money is worked out in one place, the backend's `money.py` (ADR 0001, ADR 0012), and the API's own tests cover those rules. If the fake copied them in TypeScript it would drift from the backend, and the web tests would go on passing while the real answers changed. So a test seeds the API's answer, and checks what the screen does with it and what the screen sent. The same goes for access and privacy rules: the fake checks none of them, and ignores preview. The API decides those.

This ADR is there to stop rules creeping into the fake later. If a web test needs a figure to change after a write, it seeds the new figure. It doesn't teach the fake to work it out.

**Considered options**

- **Each test file fakes `fetch` with its own URL matcher**, as before. A route change or a new screen meant editing unrelated test files, and several fakes had grown their own copies of the money rules (even splits, Dashboard rows). Rejected.
- **A shared fake that also computes**, closer to the real API. Tests would read more naturally after a write, but that's the copy of the rules described above. Rejected.
- **A demo adapter too**, like Travel Scout's sample data (ADR 0011). The demo stage runs the real API with its own data, so it isn't needed.

**Consequences**

- `tripApi.test.ts` is the only test of the Trip client that fakes `fetch`. It checks each function's method and path, the ID token and `x-preview-as` headers, how the API's status codes become `SignedOut`, `Refused` and `NotFound`, and that every route in `ROUTES` has a function. The only other web tests that fake `fetch` are `App.test.tsx`'s sign-in flow and Travel Scout's tests, which cover Scout's own client.
- After a write, a screen test checks the fake's stored records (`records(tripId)`). It checks the `calls` log only for the calls that store nothing, `splitExpense` and `extractExpense`, and to show that a screen never asked for something at all. `fail(fnName, error)` stands in for a refusal, and `hold(fnName)` keeps a call waiting so a test can see the screen mid-save.
- A test of one screen renders that screen with the client. A test of what happens across screens, such as the Dashboard loading again after a Repayment, renders `TripView` with the fake through its `client` prop (`renderTrip` in `test/renderTrip.tsx`). A test of the Trip switcher, New Trip or Sign out renders `Home` the same way (`renderHome`).
- Preview stays in `Auth` (`previewing` in `auth.ts`). TripView builds the client from `previewing(auth, id)`, and the client has no preview option of its own. Since the fake ignores preview, a test that previews as a Traveler gives `renderTrip` or `renderHome` that Traveler's own fake in `previews`, and checks which of the two was asked.
- The money screens moved in #164, and the rest (Home, Itinerary, Stop pages, Personal Notes, Checklist, Forwarding) in #165, which removed `api.ts`.
