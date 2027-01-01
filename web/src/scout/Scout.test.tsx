// Made-up Briefs and fares only: the repo is public.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Auth } from "../auth";
import { Scout } from "./Scout";
import { type CashProposal, type DayView, type Message, type OpenedProposal, scoutApi, type Thread } from "./api";

/*
 * Travel Scout's screens inside the app (#131). Scout's replies and Proposals partly come from web pages,
 * so everything Scout sends is shown as plain text, never as HTML, and only https links are clickable.
 */

const SCOUT = "https://scout.example.com";
const auth = { idToken: async () => "id-token" } as unknown as Auth;

function message(kind: Message["kind"], text: string, overrides: Partial<Message> = {}): Message {
  return { kind, text, at: "2027-01-02T10:00:00Z", asks: [], card: null, version: null, reasons: [], stretch: null, ...overrides };
}

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    thread_id: "t1",
    title: "Six of us, Nice to LA by July 19",
    status: "drafting",
    messages: [message("planner", "Six of us, Nice to LA by July 19")],
    approved_version: null,
    pending_version: null,
    calls_a_day: 20,
    calls_used_today: 2,
    ended_because: null,
    last_build_short: false,
    proposals: [],
    days: [],
    picks: { picks: [], trade: null },
    cash_days: [],
    cash_pick: null,
    ...overrides,
  };
}

/**
 * Scout's chat API, holding one thread. Records what's sent to it. `after` gives the thread Scout answers
 * with for a POST to one of the Brief's actions ("pause", "resume", "approve", ...).
 */
function fakeScout(start: Thread, opened?: OpenedProposal, after: Record<string, (t: Thread) => Thread> = {}) {
  let current = start;
  const sent: { method: string; url: string; body: any; authorization?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      const headers = (init.headers ?? {}) as Record<string, string>;
      sent.push({ method, url, body, authorization: headers.authorization });
      const { thread_id, title, status, pending_version } = current;
      if (url === `${SCOUT}/briefs` && method === "GET") {
        return Response.json({ threads: [{ thread_id, title, status, pending_version }] });
      }
      if (url === `${SCOUT}/briefs/t1` && method === "GET") return Response.json(current);
      if (url === `${SCOUT}/briefs/t1/messages` && method === "POST") {
        current = {
          ...current,
          messages: [...current.messages, message("planner", body.text), message("question", "Which cabin?")],
        };
        return Response.json(current);
      }
      const action = url.startsWith(`${SCOUT}/briefs/t1/`) ? url.slice(`${SCOUT}/briefs/t1/`.length) : "";
      if (method === "POST" && after[action]) {
        current = after[action](current);
        return Response.json(current);
      }
      if (opened && url === `${SCOUT}/briefs/t1/proposals/${opened.proposal.proposal_id}/open` && method === "POST") {
        return Response.json(opened);
      }
      return Response.json({ message: "No such route" }, { status: 404 });
    }),
  );
  return { sent };
}

beforeEach(() => window.scrollTo = vi.fn() as any);
afterEach(() => vi.unstubAllGlobals());

async function openBrief(title = "Six of us, Nice to LA by July 19") {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(title) }));
  return screen.findByRole("heading", { name: title });
}

test("a reply with HTML in it shows as plain text", async () => {
  fakeScout(
    thread({ messages: [message("question", '<b>Which</b> cabin? <img src=x onerror="alert(1)">')] }),
  );
  const { container } = render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  expect(screen.getByText('<b>Which</b> cabin? <img src=x onerror="alert(1)">')).toBeInTheDocument();
  expect(container.querySelector("b, img")).toBeNull();
});

test("sending a message in a Brief sends it to Scout with the sign-in, and shows Scout's answer", async () => {
  const { sent } = fakeScout(thread());
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  fireEvent.change(screen.getByLabelText("Message to Travel Scout"), { target: { value: "Business, please" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  const chat = screen.getByRole("list", { name: "Chat" });
  expect(await within(chat).findByText("Which cabin?")).toBeInTheDocument();
  expect(within(chat).getByText("Business, please")).toBeInTheDocument();
  expect(sent.at(-1)).toEqual({
    method: "POST",
    url: `${SCOUT}/briefs/t1/messages`,
    body: { text: "Business, please" },
    authorization: "Bearer id-token",
  });
});

/** One award day: Lisbon, with one line. */
const lisbonDay: DayView[] = [
  {
    day: "2027-07-17",
    hubs: [
      {
        city: "Lisbon",
        airports: ["LIS"],
        home: false,
        from_city: "Nice",
        getting_there: [],
        cost_per_person: null,
        best: [{ cabin: "business", points_per_seat: 70000 }],
        new_lines: 0,
        lines: [
          {
            proposal_id: "p-lis",
            flight_numbers: "ZZ 101",
            departs_at: "10:05",
            stops: 0,
            connections: [],
            arrives_at: "2027-07-17T13:10:00",
            lands_in: "EWR",
            onward: [],
            labels: [],
            change: null,
            groups: [
              { booking_group: "All", cabin: "business", seats: 6, points_per_seat: 70000, program: "Example Miles", taxes_per_seat: null, was_points_per_seat: null },
            ],
            timing: "same day",
            cards: [],
            old_prices: [],
          },
        ],
      },
    ],
  },
];

const openedLisbon: OpenedProposal = {
  proposal: {
    proposal_id: "p-lis",
    flight: "ZZ 101 LIS to EWR",
    arrives: null,
    labels: [],
    price: "70,000 points a seat",
    cash_limit_status: null,
    groups: [],
    seats: ["6 in business"],
    cash_lines: [],
    booking_links: [
      ["Example Miles", "https://miles.example/book"],
      ["Sneaky", "javascript:alert(1)"],
    ],
    warning: "Check the seats before you transfer points.",
    copy_for_the_group: "Lisbon on Jul 17",
  },
  rechecked: true,
  note: "Rechecked just now.",
  calls_a_day: 20,
  calls_used_today: 3,
};

async function openProposals() {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Screens" })).getByRole("button", { name: "Proposals" }));
  return screen.findByRole("region", { name: "Proposals" });
}

test("a Brief's Proposals tab opens a Proposal, and only its https booking links are links", async () => {
  fakeScout(thread({ days: lisbonDay, approved_version: 1, status: "running" }), openedLisbon);
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  const proposals = await openProposals();
  fireEvent.click(within(proposals).getByRole("button", { name: /Lisbon/ }));
  fireEvent.click(within(proposals).getByRole("button", { name: "Open" }));

  expect(await within(proposals).findByText("Rechecked just now.")).toBeInTheDocument();
  expect(within(proposals).getByRole("link", { name: "Example Miles" })).toHaveAttribute("href", "https://miles.example/book");
  expect(within(proposals).queryByRole("link", { name: "Sneaky" })).not.toBeInTheDocument();
  expect(within(proposals).getByText("Sneaky")).toBeInTheDocument();
});

function fare(id: string, search_url: string): CashProposal {
  return {
    proposal_id: id,
    on: "2027-05-04",
    cabin: "economy",
    cabin_matches: true,
    price: "900",
    per_person: "300.00",
    currency: "USD",
    over_cash_limit: false,
    stops: 0,
    duration_minutes: 300,
    departs_at: "2027-05-04T09:00:00",
    arrives_at: "2027-05-04T14:00:00",
    segments: [{ airline: "ZZ", flight_number: id, origin: "AAA", destination: "BBB", departs_at: null, arrives_at: null, cabin: "economy" }],
    price_level: null,
    search_url,
    seen_at: "2027-05-02T10:00:00+00:00",
    lowest_seen: null,
    as_of: null,
  };
}

test("a Cash Brief's fares link to their search only when it's an https address", async () => {
  fakeScout(
    thread({
      cash_days: [
        {
          day: "2027-05-04",
          cabins: [{ cabin: "economy", proposals: [fare("100", "https://flights.example/search"), fare("200", "javascript:alert(1)")] }],
        },
      ],
    }),
  );
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  const proposals = await openProposals();
  const [safe, sneaky] = within(within(proposals).getByRole("region", { name: "economy" })).getAllByRole("listitem");
  expect(within(safe).getByRole("link", { name: "Search on Google Flights" })).toHaveAttribute("href", "https://flights.example/search");
  expect(within(sneaky).queryByRole("link")).not.toBeInTheDocument();
  expect(within(sneaky).getByText("Search on Google Flights")).toBeInTheDocument();
});

// ---------- Pause and Resume (#145) ----------

const card = (version: number) =>
  message("brief card", `Here's version ${version} of the Brief.`, {
    card: { version, rows: [{ label: "Route", value: "Nice to LA" }] },
    version,
  });
const running = () => thread({ status: "running", approved_version: 1, messages: [card(1), message("approved", "Version 1 approved.")] });
const paused = (overrides: Partial<Thread> = {}) =>
  thread({
    status: "paused",
    approved_version: 1,
    messages: [card(1), message("approved", "Version 1 approved."), message("paused", "Paused. This Brief won't search until you resume it.")],
    ...overrides,
  });
const said = (kind: Message["kind"], text: string, changes: Partial<Thread> = {}) => (t: Thread): Thread => ({
  ...t,
  ...changes,
  messages: [...t.messages, message(kind, text)],
});

function statusTag() {
  return screen.getByRole("heading", { level: 2 }).nextElementSibling as HTMLElement;
}

test("Pause asks first, then pauses the Brief: it shows paused and a Resume button", async () => {
  const { sent } = fakeScout(running(), undefined, {
    pause: said("paused", "Paused. This Brief won't search until you resume it.", { status: "paused" }),
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));

  expect(confirm).toHaveBeenCalledWith("Pause this Brief? It stops searching until you resume it.");
  expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
  expect(within(statusTag()).getByText(/^paused, version 1$/)).toBeInTheDocument();
  expect(within(screen.getByRole("list", { name: "Chat" })).getByText(/^Paused\./)).toBeInTheDocument();
  expect(sent.at(-1)).toMatchObject({ method: "POST", url: `${SCOUT}/briefs/t1/pause` });
});

test("saying no to Pause's question sends nothing", async () => {
  const { sent } = fakeScout(running());
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();
  const before = sent.length;

  fireEvent.click(screen.getByRole("button", { name: "Pause" }));

  expect(sent.length).toBe(before);
  expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
});

test("Resume turns a paused Brief back on", async () => {
  const { sent } = fakeScout(paused(), undefined, {
    resume: said("resumed", "Resumed. Searches start on the next run.", { status: "running" }),
  });
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  expect(within(statusTag()).getByText(/^paused, version 1$/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));

  expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
  expect(within(statusTag()).getByText(/^running, version 1$/)).toBeInTheDocument();
  expect(within(screen.getByRole("list", { name: "Chat" })).getByText("Resumed. Searches start on the next run.")).toBeInTheDocument();
  expect(sent.at(-1)).toMatchObject({ method: "POST", url: `${SCOUT}/briefs/t1/resume` });
});

test("a refused Resume shows Scout's reasons in the chat, and the Brief stays paused", async () => {
  fakeScout(paused(), undefined, {
    resume: (t) => ({
      ...t,
      messages: [...t.messages, message("not resumed", "This Brief can't resume.", { reasons: ['"arrive by" has passed.'] })],
    }),
  });
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  fireEvent.click(screen.getByRole("button", { name: "Resume" }));

  const chat = screen.getByRole("list", { name: "Chat" });
  expect(await within(chat).findByText("This Brief can't resume.")).toBeInTheDocument();
  expect(within(chat).getByText('"arrive by" has passed.')).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
});

test("a paused Brief keeps its chat open: messages, Approve and stretch answers all work", async () => {
  const stretch = {
    number: 1, cabin: "business", points_per_seat: 80000, limit_points: 75000, limit_stretch: 10000,
    flight: "ZZ 1 NCE to LAX", asked_at: "2027-01-02T10:00:00Z", answer: null, answered_at: null,
  };
  const { sent } = fakeScout(
    paused({ pending_version: 2, messages: [...paused().messages, message("stretch question", "May I go up to 80,000?", { stretch }), card(2)] }),
    undefined,
    { approve: said("approved", "Version 2 approved and resumed.", { status: "running", approved_version: 2, pending_version: null }) },
  );
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  expect(screen.getByLabelText("Message to Travel Scout")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Yes, up to 80,000" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approve version 2" }));

  expect(await screen.findByText("Version 2 approved and resumed.")).toBeInTheDocument();
  expect(within(statusTag()).getByText(/^running, version 2$/)).toBeInTheDocument();
  expect(sent.at(-1)).toMatchObject({ method: "POST", url: `${SCOUT}/briefs/t1/approve`, body: { version: 2 } });
});

test("a Brief not approved yet has no Pause button, only Booked", async () => {
  fakeScout(thread({ status: "waiting for approval", pending_version: 1, messages: [card(1)] }));
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  expect(screen.getByRole("button", { name: "Booked" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
});

test("an ended Brief locks the chat and has no Pause, Resume or Booked", async () => {
  fakeScout(thread({ status: "ended", ended_because: "booked", approved_version: 1, messages: [card(1), message("ended", "Booked.")] }));
  render(<Scout api={scoutApi(auth, SCOUT)} />);
  await openBrief();

  expect(within(statusTag()).getByText(/ended: booked/)).toBeInTheDocument();
  expect(screen.queryByLabelText("Message to Travel Scout")).not.toBeInTheDocument();
  for (const name of ["Pause", "Resume", "Booked"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
});
