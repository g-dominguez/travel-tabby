import {
  type Cabin,
  type CashDay,
  type CashProposal,
  type DayView,
  type GroupSeats,
  type LineView,
  type Message,
  type Money,
  type OpenedProposal,
  type PicksView,
  type PositioningStep,
  type ScoutApi,
  ScoutError,
  type Thread,
} from "./api";

/*
 * The demo's sample Travel Scout (#137, ADR 0011): the same functions as Scout's API, answering from
 * made-up Briefs bundled with the web app. Nothing here calls Scout or seats.aero. Every flight, price,
 * program and link is invented (flight numbers use the made-up airline code ZZ, links go to example.com).
 */

function message(kind: Message["kind"], text: string, at: string, overrides: Partial<Message> = {}): Message {
  return { kind, text, at, asks: [], card: null, version: null, reasons: [], stretch: null, ...overrides };
}

function brief(overrides: Partial<Thread> & Pick<Thread, "thread_id" | "title" | "status" | "messages">): Thread {
  return {
    approved_version: null,
    pending_version: null,
    calls_a_day: 20,
    calls_used_today: 0,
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

// ---------- the running award Brief: New York to Lisbon ----------

const usd = (amount: string): Money => ({ amount, currency: "USD" });

function seats(cabin: Cabin, points_per_seat: number, program: string, was: number | null = null): GroupSeats {
  return {
    booking_group: "All four",
    cabin,
    seats: 4,
    points_per_seat,
    program,
    taxes_per_seat: usd("6"),
    was_points_per_seat: was,
  };
}

function line(overrides: Partial<LineView> & Pick<LineView, "proposal_id" | "lands_in" | "groups">): LineView {
  return {
    flight_numbers: null,
    departs_at: null,
    stops: 0,
    connections: [],
    arrives_at: null,
    onward: [],
    labels: [],
    change: null,
    timing: "same day",
    cards: [],
    old_prices: [],
    ...overrides,
  };
}

const portoToLisbon = (on: string): PositioningStep => ({
  kind: "train",
  origin: "Porto",
  destination: "Lisbon",
  on,
  nights: 0,
  cost_per_person: usd("35"),
  labels: ["separate tickets", "estimate"],
  arrives_at: `${on}T16:40:00`,
});

const LISBON_DAYS: DayView[] = [
  {
    day: "2027-06-01",
    hubs: [
      {
        city: "New York",
        airports: ["JFK", "EWR"],
        home: true,
        from_city: "New York",
        getting_there: [],
        cost_per_person: null,
        best: [
          { cabin: "business", points_per_seat: 62000 },
          { cabin: "economy", points_per_seat: 30000 },
        ],
        new_lines: 1,
        lines: [
          line({
            proposal_id: "sample-lis-1",
            flight_numbers: "ZZ 220",
            departs_at: "21:15",
            arrives_at: "2027-06-02T09:05:00",
            lands_in: "LIS",
            groups: [seats("business", 70000, "Example Miles")],
            cards: ["Example Card 280,000"],
          }),
          line({
            proposal_id: "sample-lis-2",
            flight_numbers: "ZZ 340",
            departs_at: "19:30",
            arrives_at: "2027-06-02T07:50:00",
            lands_in: "OPO",
            onward: [portoToLisbon("2027-06-02")],
            labels: ["lands in Porto"],
            change: "New",
            groups: [seats("business", 62000, "Sample Air Club", 68000)],
            cards: ["Example Card 248,000"],
          }),
          line({
            proposal_id: "sample-lis-3",
            flight_numbers: "ZZ 118, ZZ 761",
            departs_at: "17:45",
            stops: 1,
            connections: ["MAD"],
            arrives_at: "2027-06-02T11:20:00",
            lands_in: "LIS",
            groups: [seats("economy", 30000, "Example Miles")],
            cards: ["Example Card 120,000"],
          }),
        ],
      },
      {
        city: "Boston",
        airports: ["BOS"],
        home: false,
        from_city: "New York",
        getting_there: [
          {
            kind: "flight",
            origin: "LGA",
            destination: "BOS",
            on: "2027-06-01",
            nights: 0,
            cost_per_person: usd("89"),
            labels: ["separate tickets"],
            arrives_at: "2027-06-01T12:10:00",
          },
        ],
        cost_per_person: usd("89"),
        best: [{ cabin: "business", points_per_seat: 57500 }],
        new_lines: 0,
        lines: [
          line({
            proposal_id: "sample-lis-4",
            flight_numbers: "ZZ 92",
            departs_at: "18:40",
            arrives_at: "2027-06-02T06:15:00",
            lands_in: "LIS",
            groups: [seats("business", 57500, "Sample Air Club")],
            cards: ["Example Card 230,000"],
          }),
        ],
      },
    ],
  },
  {
    day: "2027-06-02",
    hubs: [
      {
        city: "New York",
        airports: ["JFK", "EWR"],
        home: true,
        from_city: "New York",
        getting_there: [],
        cost_per_person: null,
        best: [{ cabin: "premium economy", points_per_seat: 45000 }],
        new_lines: 0,
        lines: [
          line({
            proposal_id: "sample-lis-5",
            flight_numbers: "ZZ 222",
            departs_at: "21:15",
            arrives_at: "2027-06-03T09:05:00",
            lands_in: "LIS",
            groups: [seats("premium economy", 45000, "Example Miles")],
            old_prices: ["last seen May 28"],
          }),
        ],
      },
    ],
  },
];

const LISBON_PICKS: PicksView = {
  picks: [
    {
      title: "Fewest points",
      proposal_id: "sample-lis-4",
      day: "2027-06-01",
      hub: "Boston",
      route: "Boston to Lisbon",
      dates: "Jun 1 to Jun 2",
      flight: "ZZ 92, nonstop, business",
      price: "57,500 points a seat + $89 to reach Boston",
      notes: ["separate ticket to Boston"],
      cards: ["Example Card 230,000"],
    },
    {
      title: "Least cash",
      proposal_id: "sample-lis-2",
      day: "2027-06-01",
      hub: "New York",
      route: "New York to Porto, then train to Lisbon",
      dates: "Jun 1 to Jun 2",
      flight: "ZZ 340, nonstop, business",
      price: "62,000 points a seat + $41 a person",
      notes: ["lands in Porto", "train is an estimate"],
      cards: ["Example Card 248,000"],
    },
  ],
  trade: "4,500 more points a seat saves the $89 flight to Boston",
};

const lisbon = brief({
  thread_id: "sample-lisbon",
  title: "Four of us, New York to Lisbon by June 3",
  status: "running",
  approved_version: 1,
  calls_used_today: 4,
  messages: [
    message("planner", "Four of us, New York to Lisbon, landing by June 3. Business if it's under 80k points a seat.", "2027-01-02T15:00:00Z"),
    message("brief card", "Here's the Brief.", "2027-01-02T15:01:00Z", {
      card: {
        version: 1,
        rows: [
          { label: "Travelers", value: "4, flying together" },
          { label: "From", value: "New York (JFK, EWR), or Boston (BOS) if it saves points" },
          { label: "To", value: "Lisbon (LIS), or Porto (OPO) and the train" },
          { label: "Land by", value: "June 3, 2027" },
          { label: "Cabins", value: "Business up to 80,000 points a seat\nEconomy up to 35,000" },
        ],
      },
      version: 1,
    }),
    message("approved", "Approved version 1. Searching twice a day.", "2027-01-02T15:02:00Z", { version: 1 }),
    message("proposals", "Found 5 options on 2 days. The Porto one is new: business at 62,000, then a train to Lisbon.", "2027-01-06T08:00:00Z"),
  ],
  days: LISBON_DAYS,
  picks: LISBON_PICKS,
});

// ---------- the running Cash Brief: Porto to London ----------

function fare(
  id: string,
  on: string,
  perPerson: number,
  [departs, arrives]: [string, string],
  legs: [airline: string, flight: string, from: string, to: string][],
  overrides: Partial<CashProposal> = {},
): CashProposal {
  return {
    proposal_id: id,
    on,
    cabin: "economy",
    cabin_matches: true,
    price: String(perPerson * 4),
    per_person: `${perPerson}.00`,
    currency: "USD",
    over_cash_limit: perPerson > 250,
    stops: legs.length - 1,
    duration_minutes: null,
    departs_at: `${on}T${departs}:00`,
    arrives_at: `${on}T${arrives}:00`,
    segments: legs.map(([airline, flight_number, origin, destination]) => ({
      airline,
      flight_number,
      origin,
      destination,
      departs_at: null,
      arrives_at: null,
      cabin: "economy",
    })),
    price_level: "typical",
    search_url: `https://example.com/sample-fare-search/${id}`,
    seen_at: "2027-01-06T08:00:00+00:00",
    lowest_seen: null,
    as_of: null,
    ...overrides,
  };
}

const LONDON_DAYS: CashDay[] = [
  {
    day: "2027-06-14",
    cabins: [
      {
        cabin: "economy",
        proposals: [
          fare("sample-lon-1", "2027-06-14", 149, ["07:10", "09:45"], [["ZZ", "4410", "OPO", "LGW"]], {
            price_level: "low",
            lowest_seen: { price: "560", currency: "USD", on: "2027-01-04" },
          }),
          fare("sample-lon-2", "2027-06-14", 172, ["13:25", "16:00"], [["YY", "318", "OPO", "LHR"]]),
          fare("sample-lon-3", "2027-06-14", 205, ["10:05", "15:30"], [["ZZ", "1702", "OPO", "MAD"], ["ZZ", "1950", "MAD", "LHR"]]),
        ],
      },
    ],
  },
  {
    day: "2027-06-15",
    cabins: [
      {
        cabin: "economy",
        proposals: [
          fare("sample-lon-4", "2027-06-15", 188, ["08:40", "11:15"], [["YY", "322", "OPO", "LHR"]]),
          fare("sample-lon-5", "2027-06-15", 264, ["18:30", "21:05"], [["ZZ", "4416", "OPO", "LGW"]], { price_level: "high" }),
        ],
      },
    ],
  },
];

const london = brief({
  thread_id: "sample-london",
  title: "Porto to London, one way, June 14",
  status: "running",
  approved_version: 1,
  calls_used_today: 2,
  messages: [
    message("planner", "Cash fares for four, Porto to London one way on June 14. Economy, under $250 each.", "2027-01-03T09:00:00Z"),
    message("brief card", "Here's the Brief. It's a Cash Brief, so I'll check fares, not award seats.", "2027-01-03T09:00:30Z", {
      card: {
        version: 1,
        rows: [
          { label: "Travelers", value: "4" },
          { label: "From", value: "Porto (OPO)" },
          { label: "To", value: "London (LHR, LGW)" },
          { label: "Leave", value: "June 14, 2027, or the 15th" },
          { label: "Cabin", value: "Economy" },
          { label: "Cash Limit", value: "$250 a person" },
        ],
      },
      version: 1,
    }),
    message("approved", "Approved version 1. Checking fares once a day.", "2027-01-03T09:01:00Z", { version: 1 }),
    message("proposals", "5 fares on 2 days. Cheapest: $149 a person on the 14th, nonstop to Gatwick.", "2027-01-06T08:00:00Z"),
  ],
  cash_days: LONDON_DAYS,
  cash_pick: { proposal_id: "sample-lon-1", cabin: null },
});

const rome = brief({
  thread_id: "sample-rome",
  title: "Two of us, Boston to Rome, late May",
  status: "waiting for approval",
  pending_version: 1,
  messages: [
    message("planner", "Two of us, Boston to Rome, late May. Points.", "2027-01-04T18:00:00Z"),
    message("question", "Which days in late May can you leave, and which cabins would you take?", "2027-01-04T18:00:15Z", {
      asks: [{ field: "dates", about: "when to leave", vague_words: "late May" }],
    }),
    message("planner", "Any day May 20 to 27. Business, or premium economy if business is over 75k.", "2027-01-04T18:05:00Z"),
    message("brief card", "Here's the Brief. Approve it and I'll start searching twice a day.", "2027-01-04T18:05:20Z", {
      card: {
        version: 1,
        rows: [
          { label: "Travelers", value: "2, flying together" },
          { label: "From", value: "Boston (BOS)" },
          { label: "To", value: "Rome (FCO)" },
          { label: "Leave", value: "May 20 to 27, 2027" },
          { label: "Cabins", value: "Business up to 75,000 points a seat\nPremium economy up to 45,000" },
          { label: "Searches", value: "Twice a day, until you mark it booked or pause it" },
        ],
      },
      version: 1,
    }),
  ],
});

const tokyo = brief({
  thread_id: "sample-tokyo",
  title: "Chicago to Tokyo in April",
  status: "drafting",
  messages: [
    message("planner", "Chicago to Tokyo in April, with points.", "2027-01-05T20:00:00Z"),
    message(
      "question",
      "A few things before I can write the Brief:\n1. How many of you are going, and is everyone flying together?\n2. Which dates in April can you leave, and by when do you need to land?\n3. Which cabins would you take, and what's the most points a seat you'd pay?",
      "2027-01-05T20:00:20Z",
      {
        asks: [
          { field: "travelers", about: "how many are going", vague_words: "" },
          { field: "dates", about: "when to leave and land", vague_words: "in April" },
          { field: "cabins", about: "cabins and points limit", vague_words: "" },
        ],
      },
    ),
  ],
});

// ---------- the paused award Brief (#145): off until resumed, its chat still open ----------

const honolulu = brief({
  thread_id: "sample-honolulu",
  title: "Two of us, Seattle to Honolulu in October",
  status: "paused",
  approved_version: 1,
  messages: [
    message("planner", "Two of us, Seattle to Honolulu, any week in October. Economy with points.", "2027-01-01T17:00:00Z"),
    message("brief card", "Here's the Brief. Approve it and I'll start searching twice a day.", "2027-01-01T17:00:20Z", {
      card: {
        version: 1,
        rows: [
          { label: "Travelers", value: "2, flying together" },
          { label: "From", value: "Seattle (SEA)" },
          { label: "To", value: "Honolulu (HNL)" },
          { label: "Leave", value: "October 1 to 24, 2027" },
          { label: "Cabins", value: "Economy up to 25,000 points a seat" },
          { label: "Searches", value: "Twice a day, until you mark it booked or pause it" },
        ],
      },
      version: 1,
    }),
    message("approved", "Approved version 1. Searching twice a day.", "2027-01-01T17:01:00Z", { version: 1 }),
    message(
      "paused",
      "Paused. This Brief won't search, build Proposals or send alerts until you resume it. You can still change it here.",
      "2027-01-02T08:30:00Z",
    ),
  ],
});

/** Newest first, as Scout lists them. */
const SAMPLE_BRIEFS: Thread[] = [tokyo, rome, london, lisbon, honolulu];

function find(id: string): Thread {
  const found = SAMPLE_BRIEFS.find((t) => t.thread_id === id);
  if (!found) throw new ScoutError("There's no sample Brief with that name.");
  return found;
}

/** A sample Proposal, opened: built from its line, never rechecked (a real open may spend a seats.aero call). */
function opened(brief: Thread, proposalId: string): OpenedProposal {
  const found = brief.days.flatMap((d) => d.hubs.flatMap((h) => h.lines.map((l) => ({ day: d.day, hub: h, line: l }))))
    .find((f) => f.line.proposal_id === proposalId);
  if (!found) throw new ScoutError("There's no sample Proposal with that name.");
  const { day, hub, line: l } = found;
  const [group] = l.groups;
  const flight = `${l.flight_numbers} ${hub.airports[0]} to ${l.lands_in}`;
  const price = `${group.points_per_seat.toLocaleString("en-US")} points a seat, plus $6 taxes a seat`;
  return {
    proposal: {
      proposal_id: l.proposal_id,
      flight,
      arrives: l.arrives_at,
      labels: l.labels,
      price,
      cash_limit_status: null,
      groups: [{ booking_group: group.booking_group, line: `${group.seats} in ${group.cabin} on ${group.program}`, details: l.cards }],
      seats: [`${group.seats} in ${group.cabin}`],
      cash_lines: [...hub.getting_there, ...l.onward].map((step) => `${step.kind} ${step.origin} to ${step.destination}: about $${step.cost_per_person?.amount ?? "?"} a person`),
      booking_links: [[group.program, `https://example.com/sample-booking/${l.proposal_id}`]],
      warning: "Sample data: this flight doesn't exist. On the real Scout, check the seats before you transfer points.",
      copy_for_the_group: `${flight}, leaving ${day} at ${l.departs_at}. ${price}.`,
    },
    rechecked: false,
    note: "This is a sample Proposal, so its seats aren't rechecked.",
    calls_a_day: brief.calls_a_day,
    calls_used_today: brief.calls_used_today,
  };
}

/** What anything that would start or change a Brief answers in the demo. */
async function readOnly(): Promise<never> {
  throw new ScoutError("This is a sample Brief, so it can't be changed. The real Travel Scout runs on live daily search limits.");
}

export function sampleScoutApi(): ScoutApi {
  return {
    thread: async (id: string) => find(id),
    start: readOnly,
    say: readOnly,
    approve: readOnly,
    booked: readOnly,
    pause: readOnly,
    resume: readOnly,
    answerStretch: readOnly,
    openProposal: async (id: string, proposalId: string) => opened(find(id), proposalId),
    threads: async () => ({
      threads: SAMPLE_BRIEFS.map(({ thread_id, title, status, pending_version }) => ({ thread_id, title, status, pending_version })),
    }),
  };
}
