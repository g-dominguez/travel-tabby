// Made-up Briefs and fares only: the repo is public.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

/*
 * Links into Scout from its emails (#138): ?scout={briefId} opens that Brief, with &day=&hub= its Proposals
 * on that day and hub, and #stretch-{n} its Chat at that stretch question. Anyone the link can't take there
 * (no Scout, the demo, a Brief that isn't theirs) gets Tabby's home as usual.
 */

const SCOUT = "https://scout.example.com";
const COGNITO = "https://cognito-idp.us-east-1.amazonaws.com/";
const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1", scoutApiUrl: SCOUT };

const idToken = () => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.s`;

function signIn() {
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: idToken(), refreshToken: "r" }));
}

function open(address: string) {
  window.history.replaceState(null, "", address);
}

const message = (kind: string, text: string, extra = {}) => ({
  kind,
  text,
  at: "2027-01-02T10:00:00Z",
  asks: [],
  card: null,
  version: null,
  reasons: [],
  stretch: null,
  ...extra,
});

function hub(city: string, flight: string) {
  return {
    city,
    airports: [],
    home: false,
    from_city: "Nice",
    getting_there: [],
    cost_per_person: null,
    best: [{ cabin: "business", points_per_seat: 70000 }],
    new_lines: 0,
    lines: [
      {
        proposal_id: `p-${flight}`,
        flight_numbers: flight,
        departs_at: "10:05",
        stops: 0,
        connections: [],
        arrives_at: null,
        lands_in: "EWR",
        onward: [],
        labels: [],
        change: null,
        groups: [{ booking_group: "All", cabin: "business", seats: 6, points_per_seat: 70000, program: "Example Miles", taxes_per_seat: null, was_points_per_seat: null }],
        timing: "same day",
        cards: [],
        old_prices: [],
      },
    ],
  };
}

const BRIEF = {
  thread_id: "t1",
  title: "Six of us, Nice to LA by July 19",
  status: "running",
  messages: [
    message("planner", "Six of us, Nice to LA by July 19"),
    message("stretch question", "Business is 90,000 a seat. Stretch to it?", {
      stretch: { number: 2, cabin: "business", points_per_seat: 90000, limit_points: 80000, limit_stretch: 95000, flight: "ZZ 9", asked_at: "2027-01-02T10:00:00Z", answer: null, answered_at: null },
    }),
  ],
  approved_version: 1,
  pending_version: null,
  calls_a_day: 20,
  calls_used_today: 2,
  ended_because: null,
  last_build_short: false,
  proposals: [],
  days: [
    { day: "2027-07-17", hubs: [hub("Lisbon", "ZZ 101")] },
    { day: "2027-07-18", hubs: [hub("Lisbon", "ZZ 201"), hub("Madrid", "ZZ 202")] },
  ],
  picks: { picks: [], trade: null },
  cash_days: [],
  cash_pick: null,
};

function fare(on: string, flight: string) {
  return {
    proposal_id: `f-${flight}`,
    on,
    cabin: "economy",
    cabin_matches: true,
    price: "900",
    per_person: "300.00",
    currency: "USD",
    over_cash_limit: false,
    stops: 0,
    duration_minutes: 300,
    departs_at: `${on}T09:00:00`,
    arrives_at: `${on}T14:00:00`,
    segments: [{ airline: "ZZ", flight_number: flight, origin: "BOS", destination: "DEN", departs_at: null, arrives_at: null, cabin: "economy" }],
    price_level: null,
    search_url: "https://flights.example/search",
    seen_at: "2027-05-02T10:00:00+00:00",
    lowest_seen: null,
    as_of: null,
  };
}

/** A Cash Brief, t2: fares on three days, no hubs. */
const CASH_BRIEF = {
  ...BRIEF,
  thread_id: "t2",
  title: "Three of us, Boston to Denver in May",
  messages: [message("planner", "Three of us, Boston to Denver in May")],
  days: [],
  cash_days: ["2027-05-04", "2027-05-05", "2027-05-06"].map((day, i) => ({
    day,
    cabins: [{ cabin: "economy", proposals: [fare(day, `${i + 1}00`)] }],
  })),
};

/** Our API (one Conductor, no Trips) and Scout's, holding one Brief, t1. */
function fakeBackend({ isConductor = true, scoutStatus = 200, config = CONFIG as Record<string, unknown> } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url === "/config.json") return Response.json(config);
      if (url === COGNITO) {
        // Signing in with a code from email: any code works here.
        const target = (init.headers as Record<string, string>)["x-amz-target"];
        return target.endsWith("InitiateAuth")
          ? Response.json({ ChallengeName: "EMAIL_OTP", Session: "s" })
          : Response.json({ AuthenticationResult: { IdToken: idToken(), RefreshToken: "r" } });
      }
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [] });
      if (url.startsWith(SCOUT) && scoutStatus !== 200) {
        return Response.json({ message: "This sign-in can't use Travel Scout" }, { status: scoutStatus });
      }
      const summary = ({ thread_id, title, status, pending_version }: Pick<typeof BRIEF, "thread_id" | "title" | "status" | "pending_version">) => ({ thread_id, title, status, pending_version });
      if (url === `${SCOUT}/briefs`) return Response.json({ threads: [summary(BRIEF), summary(CASH_BRIEF)] });
      if (url === `${SCOUT}/briefs/t1`) return Response.json(BRIEF);
      if (url === `${SCOUT}/briefs/t2`) return Response.json(CASH_BRIEF);
      return Response.json({ message: "No such Brief" }, { status: 404 });
    }),
  );
}

/** Let pending answers land and the page re-render. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const briefHeading = () => screen.findByRole("heading", { name: BRIEF.title });

beforeEach(() => {
  localStorage.clear();
  window.scrollTo = vi.fn() as any;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  open("/");
});

test("a signed-in Conductor opening ?scout= lands on that Brief in Scout", async () => {
  signIn();
  fakeBackend();
  open("/?scout=t1");
  render(<App />);

  expect(await briefHeading()).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "Travel Scout" })).toBeInTheDocument();
});

test("?scout= with day and hub opens that Brief's Proposals on that day, with that hub open", async () => {
  signIn();
  fakeBackend();
  open("/?scout=t1&day=2027-07-18&hub=Madrid");
  render(<App />);

  const proposals = await screen.findByRole("region", { name: "Proposals" });
  const days = within(proposals).getByRole("tablist", { name: "Day the flight leaves" });
  expect(within(days).getByRole("tab", { selected: true })).toHaveTextContent("Jul 18");
  expect(within(proposals).getByRole("button", { name: /Madrid/ })).toHaveAttribute("aria-expanded", "true");
  expect(within(proposals).getByRole("button", { name: /Lisbon/ })).toHaveAttribute("aria-expanded", "false");
  expect(within(proposals).getByText("ZZ 202", { exact: false })).toBeInTheDocument();
});

test("?scout= with #stretch-n opens that Brief's Chat, scrolled to that stretch question", async () => {
  signIn();
  fakeBackend();
  open("/?scout=t1#stretch-2");
  render(<App />);

  // The scroll comes just after the Chat shows, so wait for it.
  await waitFor(() => {
    const chat = screen.getByRole("list", { name: "Chat" });
    const question = within(chat).getByText("Business is 90,000 a seat. Stretch to it?").closest("li");
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(question);
  });
});

test("signed out, ?scout= shows sign-in first, then lands on that Brief", async () => {
  fakeBackend();
  open("/?scout=t1&day=2027-07-18&hub=Madrid");
  render(<App />);

  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "olivia@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in code" }));
  fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "12345678" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  expect(await briefHeading()).toBeInTheDocument();
  const proposals = await screen.findByRole("region", { name: "Proposals" });
  expect(within(proposals).getByRole("button", { name: /Madrid/ })).toHaveAttribute("aria-expanded", "true");
});

test("a Brief that isn't theirs, or doesn't exist, opens Tabby's home as usual, with no error", async () => {
  signIn();
  fakeBackend();
  open("/?scout=someone-elses");
  render(<App />);

  // The switch is still there for Scout itself.
  expect(await screen.findByRole("button", { name: "Scout" })).toBeInTheDocument();
  await settle();
  expect(screen.getByText("No Trips yet.")).toBeVisible();
  expect(screen.queryByRole("heading", { level: 1, name: "Travel Scout" })).not.toBeInTheDocument();
  expect(screen.queryByText("No such Brief")).not.toBeInTheDocument();
  expect(window.location.search).toBe("");
});

test("after a link to a Brief that isn't theirs, Scout still opens on the Briefs list", async () => {
  signIn();
  fakeBackend();
  open("/?scout=someone-elses");
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Scout" }));
  expect(await screen.findByRole("button", { name: new RegExp(BRIEF.title) })).toBeInTheDocument();
  expect(screen.queryByText("No such Brief")).not.toBeInTheDocument();
});

test("a Conductor Scout doesn't let in (403) gets Tabby's home as usual, with no error", async () => {
  signIn();
  fakeBackend({ scoutStatus: 403 });
  open("/?scout=t1");
  render(<App />);

  await screen.findByText("No Trips yet.");
  await settle();
  expect(screen.getByText("No Trips yet.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Scout" })).not.toBeInTheDocument();
  expect(screen.queryByText("This sign-in can't use Travel Scout")).not.toBeInTheDocument();
});

test("on the demo, a link gets the demo's home as usual, and the sample Scout opens on its Briefs list", async () => {
  signIn();
  fakeBackend({ config: { ...CONFIG, demoUsers: { conductor: "c@demo.example.com", traveler: "t@demo.example.com", secondTraveler: "t2@demo.example.com" }, scoutDemo: true } });
  // One of the sample's own Briefs: even that isn't opened from a link.
  open("/?scout=sample-lisbon");
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Scout" }));
  expect(await screen.findByRole("heading", { name: "Sample data" })).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Chat" })).not.toBeInTheDocument();
});

test("once a link has opened its Brief, the address is cleaned up, so a reload doesn't reopen it", async () => {
  signIn();
  fakeBackend();
  open("/?scout=t1#stretch-2");
  render(<App />);

  await briefHeading();
  expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
});

test("?scout= with a day opens a Cash Brief's Proposals on that day", async () => {
  signIn();
  fakeBackend();
  open("/?scout=t2&day=2027-05-06");
  render(<App />);

  const proposals = await screen.findByRole("region", { name: "Proposals" });
  const days = within(proposals).getByRole("tablist", { name: "Day the flight leaves" });
  expect(within(days).getByRole("tab", { selected: true })).toHaveTextContent("May 6");
});
