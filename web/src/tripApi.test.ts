/*
 * The one web test that fakes fetch (#164): what each tripApi function sends, and how the API's
 * answers become errors. Screen tests use test/memoryTripApi.ts instead (ADR 0013).
 */
import { afterEach, expect, test, vi } from "vitest";
import { previewing } from "./auth";
import type { Auth } from "./auth";
import { NotFound, Refused, SignedOut, tripApi, type TripApi } from "./tripApi";

const signedIn = { idToken: async () => "token-1", demoUsers: null } as unknown as Auth;
const signedOut = { idToken: async () => null, demoUsers: null } as unknown as Auth;

type Sent = { method: string; url: string; headers: Record<string, string>; body: unknown };

/** Stands in for the network: records each request, and answers them all with the given response. */
function answering(respond: () => Response = () => Response.json({})) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({
        method: init.method ?? "GET",
        url,
        headers: (init.headers ?? {}) as Record<string, string>,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      return respond();
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

const trip = (api: TripApi) => api.trip("europe");
const EXPENSE = { description: "Hotel", dateCharged: "2027-06-01", total: 100_00, category: "Lodging", privateNote: "", evenAmong: ["max"] };
const REPAYMENT = { travelerId: "max", amount: 10_00, date: "2027-06-02", method: "Zelle", note: "" };
const STOP = { name: "Lisbon", arrivalDate: "2027-06-01", departureDate: "2027-06-04" };
const PLAN = { title: "Boat tour", date: "2027-06-02", time: "", place: "", note: "", travel: false };
const NOTE = { text: "Bring sunscreen", shared: true };

/** Each function, how it's called, and the request it should make. */
const ROUTES: [string, (api: TripApi) => Promise<unknown>, string, string, unknown?][] = [
  ["me", (api) => api.me(), "GET", "/api/me"],
  ["trips", (api) => api.trips(), "GET", "/api/trips"],
  ["createTrip", (api) => api.createTrip({ name: "Europe", startDate: "2027-06-01", endDate: "2027-06-15", howToPay: "" }), "POST", "/api/trips",
    { name: "Europe", startDate: "2027-06-01", endDate: "2027-06-15", howToPay: "" }],
  ["getTrip", (api) => trip(api).getTrip(), "GET", "/api/trips/europe"],
  ["editTrip", (api) => trip(api).editTrip({ name: "E", startDate: "2027-06-01", endDate: "2027-06-15", howToPay: "Zelle" }), "PATCH", "/api/trips/europe",
    { name: "E", startDate: "2027-06-01", endDate: "2027-06-15", howToPay: "Zelle" }],
  ["addTraveler", (api) => trip(api).addTraveler({ name: "Max", email: null }), "POST", "/api/trips/europe/travelers", { name: "Max", email: null }],
  ["changeTraveler", (api) => trip(api).changeTraveler("max", { active: false }), "PATCH", "/api/trips/europe/travelers/max", { active: false }],
  ["deleteTraveler", (api) => trip(api).deleteTraveler("max"), "DELETE", "/api/trips/europe/travelers/max"],
  ["expenses", (api) => trip(api).expenses(), "GET", "/api/trips/europe/expenses"],
  ["myExpenses", (api) => trip(api).myExpenses(), "GET", "/api/trips/europe/expenses"],
  ["getExpense", (api) => trip(api).getExpense("e1"), "GET", "/api/trips/europe/expenses/e1"],
  ["addExpense", (api) => trip(api).addExpense(EXPENSE), "POST", "/api/trips/europe/expenses", EXPENSE],
  ["editExpense", (api) => trip(api).editExpense("e1", EXPENSE), "PUT", "/api/trips/europe/expenses/e1", EXPENSE],
  ["deleteExpense", (api) => trip(api).deleteExpense("e1"), "DELETE", "/api/trips/europe/expenses/e1"],
  ["splitExpense", (api) => trip(api).splitExpense({ total: 100_00, evenAmong: ["max"] }), "POST", "/api/trips/europe/expenses/split",
    { total: 100_00, evenAmong: ["max"] }],
  ["extractExpense", (api) => trip(api).extractExpense({ text: "Booked!" }), "POST", "/api/trips/europe/expenses/extract", { text: "Booked!" }],
  ["drafts", (api) => trip(api).drafts(), "GET", "/api/trips/europe/drafts"],
  ["saveDraft", (api) => trip(api).saveDraft("msg-1", { ...EXPENSE, bookingRef: "" }), "POST", "/api/trips/europe/drafts/msg-1/save", { ...EXPENSE, bookingRef: "" }],
  ["discardDraft", (api) => trip(api).discardDraft("msg-1"), "DELETE", "/api/trips/europe/drafts/msg-1"],
  ["repayments", (api) => trip(api).repayments(), "GET", "/api/trips/europe/repayments"],
  ["getRepayment", (api) => trip(api).getRepayment("r1"), "GET", "/api/trips/europe/repayments/r1"],
  ["addRepayment", (api) => trip(api).addRepayment(REPAYMENT), "POST", "/api/trips/europe/repayments", REPAYMENT],
  ["editRepayment", (api) => trip(api).editRepayment("r1", REPAYMENT), "PUT", "/api/trips/europe/repayments/r1", REPAYMENT],
  ["deleteRepayment", (api) => trip(api).deleteRepayment("r1"), "DELETE", "/api/trips/europe/repayments/r1"],
  ["myBalance", (api) => trip(api).myBalance(), "GET", "/api/trips/europe/balance"],
  ["myLines", (api) => trip(api).myLines(), "GET", "/api/trips/europe/lines"],
  ["dashboard", (api) => trip(api).dashboard(), "GET", "/api/trips/europe/dashboard"],
  ["addStop", (api) => trip(api).addStop(STOP), "POST", "/api/trips/europe/stops", STOP],
  ["editStop", (api) => trip(api).editStop("lisbon", STOP), "PUT", "/api/trips/europe/stops/lisbon", STOP],
  ["deleteStop", (api) => trip(api).deleteStop("lisbon"), "DELETE", "/api/trips/europe/stops/lisbon"],
  ["deletingStop", (api) => trip(api).deletingStop("lisbon"), "GET", "/api/trips/europe/stops/lisbon/deleting"],
  ["saveGroupDetails", (api) => trip(api).saveGroupDetails("lisbon", { wifiName: "Casa" }), "PUT", "/api/trips/europe/stops/lisbon/group-details",
    { wifiName: "Casa" }],
  ["addPlan", (api) => trip(api).addPlan(PLAN), "POST", "/api/trips/europe/plans", PLAN],
  ["editPlan", (api) => trip(api).editPlan("boat", PLAN), "PUT", "/api/trips/europe/plans/boat", PLAN],
  ["deletePlan", (api) => trip(api).deletePlan("boat"), "DELETE", "/api/trips/europe/plans/boat"],
  ["deletingPlan", (api) => trip(api).deletingPlan("boat"), "GET", "/api/trips/europe/plans/boat/deleting"],
  ["the Trip's notes: list", (api) => trip(api).notes({ on: "trip" }).list(), "GET", "/api/trips/europe/notes"],
  ["the Trip's notes: add", (api) => trip(api).notes({ on: "trip" }).add(NOTE), "POST", "/api/trips/europe/notes", NOTE],
  ["the Trip's notes: edit", (api) => trip(api).notes({ on: "trip" }).edit("n1", NOTE), "PUT", "/api/trips/europe/notes/n1", NOTE],
  ["the Trip's notes: delete", (api) => trip(api).notes({ on: "trip" }).delete("n1"), "DELETE", "/api/trips/europe/notes/n1"],
  ["a Stop's notes: list", (api) => trip(api).notes({ on: "stop", id: "lisbon" }).list(), "GET", "/api/trips/europe/stops/lisbon/notes"],
  ["a Stop's notes: add", (api) => trip(api).notes({ on: "stop", id: "lisbon" }).add(NOTE), "POST", "/api/trips/europe/stops/lisbon/notes", NOTE],
  ["a Stop's notes: edit", (api) => trip(api).notes({ on: "stop", id: "lisbon" }).edit("n1", NOTE), "PUT", "/api/trips/europe/stops/lisbon/notes/n1", NOTE],
  ["a Stop's notes: delete", (api) => trip(api).notes({ on: "stop", id: "lisbon" }).delete("n1"), "DELETE", "/api/trips/europe/stops/lisbon/notes/n1"],
  ["a Plan's notes: list", (api) => trip(api).notes({ on: "plan", id: "boat" }).list(), "GET", "/api/trips/europe/plans/boat/notes"],
  ["a Plan's notes: add", (api) => trip(api).notes({ on: "plan", id: "boat" }).add(NOTE), "POST", "/api/trips/europe/plans/boat/notes", NOTE],
  ["a Plan's notes: edit", (api) => trip(api).notes({ on: "plan", id: "boat" }).edit("n1", NOTE), "PUT", "/api/trips/europe/plans/boat/notes/n1", NOTE],
  ["a Plan's notes: delete", (api) => trip(api).notes({ on: "plan", id: "boat" }).delete("n1"), "DELETE", "/api/trips/europe/plans/boat/notes/n1"],
  ["checklist", (api) => trip(api).checklist(), "GET", "/api/trips/europe/checklist"],
  ["addChecklistItem", (api) => trip(api).addChecklistItem({ text: "Passport", shared: false }), "POST", "/api/trips/europe/checklist",
    { text: "Passport", shared: false }],
  ["changeChecklistItem", (api) => trip(api).changeChecklistItem("i1", { text: "Passport", shared: false, ticked: true }), "PUT",
    "/api/trips/europe/checklist/i1", { text: "Passport", shared: false, ticked: true }],
  ["deleteChecklistItem", (api) => trip(api).deleteChecklistItem("i1"), "DELETE", "/api/trips/europe/checklist/i1"],
  ["addGroupItem", (api) => trip(api).addGroupItem({ text: "Adapter" }), "POST", "/api/trips/europe/group-items", { text: "Adapter" }],
  ["changeGroupItem", (api) => trip(api).changeGroupItem("g1", { text: "Adapter" }), "PUT", "/api/trips/europe/group-items/g1", { text: "Adapter" }],
  ["deleteGroupItem", (api) => trip(api).deleteGroupItem("g1"), "DELETE", "/api/trips/europe/group-items/g1"],
  ["tickGroupItem", (api) => trip(api).tickGroupItem("g1", true), "PUT", "/api/trips/europe/group-items/g1/tick", { ticked: true }],
  ["getForwarding", (api) => trip(api).getForwarding(), "GET", "/api/trips/europe/forwarding"],
  ["newForwardingAddress", (api) => trip(api).newForwardingAddress(), "POST", "/api/trips/europe/forwarding", {}],
  ["turnOffForwarding", (api) => trip(api).turnOffForwarding(), "DELETE", "/api/trips/europe/forwarding"],
];

test.each(ROUTES)("%s asks the API with the right method and path", async (_, call, method, url, body) => {
  const sent = answering(() => Response.json({ expenses: [], repayments: [], drafts: [], trips: [], lines: [], shares: [] }));
  await call(tripApi(signedIn));
  expect(sent.map(({ method, url, body }) => ({ method, url, body }))).toEqual([{ method, url, body }]);
});

test("itinerary asks for the Stops and the Plans together, and answers both", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => Response.json(url.endsWith("/stops") ? { stops: [{ id: "lisbon" }] } : { plans: [{ id: "boat" }] })),
  );
  expect(await trip(tripApi(signedIn)).itinerary()).toEqual({ stops: [{ id: "lisbon" }], plans: [{ id: "boat" }] });
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url).sort()).toEqual(["/api/trips/europe/plans", "/api/trips/europe/stops"]);
});

test("lists come back without the envelope the API wraps them in", async () => {
  answering(() => Response.json({ expenses: [{ id: "e1" }], repayments: [{ id: "r1" }], lines: [{ travelerId: "max" }], shares: [{ amount: 1 }] }));
  const calls = trip(tripApi(signedIn));
  expect(await calls.expenses()).toEqual([{ id: "e1" }]);
  expect(await calls.repayments()).toEqual([{ id: "r1" }]);
  expect(await calls.myLines()).toEqual([{ travelerId: "max" }]);
  expect(await calls.splitExpense({ total: 1, evenAmong: ["max"] })).toEqual([{ amount: 1 }]);
});

test("every request carries the ID token, and JSON only when it sends a body", async () => {
  const sent = answering();
  await trip(tripApi(signedIn)).dashboard();
  await trip(tripApi(signedIn)).addRepayment(REPAYMENT);
  expect(sent[0].headers).toEqual({ authorization: "Bearer token-1" });
  expect(sent[1].headers).toEqual({ authorization: "Bearer token-1", "content-type": "application/json" });
});

test("in a preview every request asks the API to answer as that Traveler", async () => {
  const sent = answering();
  await trip(tripApi(previewing(signedIn, "max"))).myBalance();
  expect(sent[0].headers).toEqual({ authorization: "Bearer token-1", "x-preview-as": "max" });
});

test("signed out, nothing is sent", async () => {
  const sent = answering();
  await expect(trip(tripApi(signedOut)).expenses()).rejects.toBeInstanceOf(SignedOut);
  expect(sent).toEqual([]);
});

/** What calling the API throws when it answers this. */
async function thrownFor(response: Response): Promise<unknown> {
  answering(() => response);
  return trip(tripApi(signedIn)).expenses().catch((error: unknown) => error);
}

test("401 is SignedOut", async () => {
  expect(await thrownFor(Response.json({ error: "unauthorized" }, { status: 401 }))).toBeInstanceOf(SignedOut);
});

test.each([400, 403])("%i is Refused, with the API's reason", async (status) => {
  const error = await thrownFor(Response.json({ error: "only its Payer can change an Expense" }, { status }));
  expect(error).toBeInstanceOf(Refused);
  expect((error as Error).message).toBe("only its Payer can change an Expense");
});

test("a 400 with no reason still says something", async () => {
  const error = await thrownFor(new Response("not json", { status: 400 }));
  expect(error).toBeInstanceOf(Refused);
  expect((error as Error).message).toBe("That didn't work.");
});

test.each([429, 503])("%i is Refused when the API gave its own reason", async (status) => {
  const error = await thrownFor(Response.json({ error: "Daily limit reached, try tomorrow" }, { status }));
  expect(error).toBeInstanceOf(Refused);
  expect((error as Error).message).toBe("Daily limit reached, try tomorrow");
});

test.each([429, 503])("a gateway's %i with no reason of ours is a plain Error, not Refused", async (status) => {
  const error = await thrownFor(new Response("Service Unavailable", { status }));
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(Refused);
});

test("404 is NotFound", async () => {
  expect(await thrownFor(Response.json({ error: "not found" }, { status: 404 }))).toBeInstanceOf(NotFound);
});

test.each([409, 500])("any other failure, such as %i, is a plain Error", async (status) => {
  const error = await thrownFor(Response.json({ error: "That Stop or Plan changed while saving." }, { status }));
  expect(error).toBeInstanceOf(Error);
  expect([SignedOut, Refused, NotFound].some((kind) => error instanceof kind)).toBe(false);
});

test("the client covers every route the API has", async () => {
  // Every method and path pattern in handler.py's ROUTES but the unauthenticated health check.
  const { readFile } = await import("node:fs/promises");
  // Tests run from web/ (npm test there, and in CI).
  const handler = await readFile(`${process.cwd()}/../api/src/travel_tabby_api/handler.py`, "utf8");
  const routes = [...handler.matchAll(/\("(GET|POST|PUT|PATCH|DELETE)", r"([^"]+)"/g)]
    .map(([, method, path]) => `${method} ${path.replace(/\(\?P<\w+>\[\^\/\]\+\)/g, "*")}`)
    .filter((route) => route !== "GET /api/health");
  // itinerary's two requests are checked in their own test above.
  const covered = [...ROUTES.map(([, , method, url]) => `${method} ${url}`), "GET /api/trips/europe/stops", "GET /api/trips/europe/plans"];
  const matches = (route: string) => {
    const pattern = new RegExp(`^${route.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+")}$`);
    return covered.some((request) => pattern.test(request));
  };
  expect(routes.length).toBeGreaterThan(50);
  expect(routes.filter((route) => !matches(route))).toEqual([]);
});
