/*
 * The web app's client for our API (#164): one typed function per route in the API's ROUTES
 * (api/src/travel_tabby_api/handler.py), each named after its handler. Screens call these and never
 * build an /api/... path: only this file knows the routes. Tests use the in-memory adapter in
 * test/memoryTripApi.ts instead (ADR 0013), which has the same functions.
 *
 * It follows Travel Scout's client (scout/api.ts). The shapes it sends and gets are in the modules
 * they belong to (expenses.ts, repayments.ts, trips.ts, ...); ADR 0003 explains the copy.
 */
import type { Auth } from "./auth";
import type { Checklist, GroupItem, Item } from "./Checklist";
import type { DashboardData } from "./Dashboard";
import type {
  Draft,
  Expense,
  ExpenseDraft,
  ExpenseRequest,
  ExtractRequest,
  MyExpenses,
  Share,
  SplitRequest,
  TravelerExpense,
  TravelerExpenseRequest,
} from "./expenses";
import type { ForwardingState } from "./Forwarding";
import type { Me } from "./Home";
import type { Note, Notes } from "./PersonalNotes";
import type { Plan, PlanRequest } from "./plans";
import type { Line, ListedRepayment, MyBalance, RepaymentRequest } from "./repayments";
import type { GroupDetails, Stop, StopRequest } from "./stops";
import type { Trip, TripSummary } from "./trips";

/** The sign-in has run out, or there is none (401). */
export class SignedOut extends Error {}

/** The API turned a request down (400, 403, or 429 for a daily limit), or couldn't do it just now (503).
 * The message is its reason, in plain words. */
export class Refused extends Error {}

/** The API found no such thing (404): never there, or gone since, such as an Expense Draft already saved. */
export class NotFound extends Error {}

/** What creating a Trip sends: its details, the Trip Currency, and the Conductor's own name. */
export type NewTrip = { name: string; startDate: string; endDate: string; howToPay: string; currency?: string; conductorName?: string };

/** What editing a Trip sends. The Trip Currency never changes. */
export type TripEdit = { name: string; startDate: string; endDate: string; howToPay: string };

/** What changing a Traveler sends: only the fields that change. */
export type TravelerChange = { name?: string; active?: boolean; email?: string };

/** Whose Personal Notes: the Trip's, a Stop's or a Plan's. */
export type NotesTarget = { on: "trip" } | { on: "stop"; id: string } | { on: "plan"; id: string };

/** A Personal Note's text and whether it's Shared: what adding or editing one sends. */
export type NoteRequest = { text: string; shared: boolean };

/** What the Conductor's Stop or Plan delete warns about: how many Personal Notes go with it. */
export type Deleting = { personalNotes: number };

/** Answered by a delete that sends nothing back but what it deleted. */
export type Deleted = { deleted: string };

/** The calls about one Trip's Personal Notes. */
export type NotesApi = {
  list: () => Promise<Notes>;
  add: (note: NoteRequest) => Promise<Note>;
  edit: (noteId: string, note: NoteRequest) => Promise<Note>;
  delete: (noteId: string) => Promise<unknown>;
};

/** Everything the app can ask about one Trip. tripApi(auth).trip(id) makes one; so does memoryTripApi's tripFor. */
export type TripCalls = {
  getTrip: () => Promise<Trip>;
  editTrip: (trip: TripEdit) => Promise<Trip>;

  addTraveler: (traveler: { name: string; email: string | null }) => Promise<Trip>;
  changeTraveler: (travelerId: string, change: TravelerChange) => Promise<Trip>;
  /** Answers with the whole Trip as it now is, like every roster change. */
  deleteTraveler: (travelerId: string) => Promise<Trip>;

  /** The Conductor's list: every Expense they paid or have a Share in, in full where they paid it. */
  expenses: () => Promise<Expense[]>;
  /** A Traveler's view of the same route: their Expenses, and their own Shares added up per Category. */
  myExpenses: () => Promise<MyExpenses>;
  getExpense: (expenseId: string) => Promise<Expense | TravelerExpense>;
  addExpense: (expense: ExpenseRequest | TravelerExpenseRequest) => Promise<Expense>;
  editExpense: (expenseId: string, expense: ExpenseRequest | TravelerExpenseRequest) => Promise<Expense>;
  deleteExpense: (expenseId: string) => Promise<Deleted>;
  /** The Shares an Expense would get, worked out by the API without saving anything. */
  splitExpense: (request: SplitRequest) => Promise<Share[]>;
  /** A Booking Confirmation read into values for the Add Expense form. Saves nothing. */
  extractExpense: (request: ExtractRequest) => Promise<Draft>;

  drafts: () => Promise<ExpenseDraft[]>;
  saveDraft: (draftId: string, expense: ExpenseRequest) => Promise<Expense>;
  discardDraft: (draftId: string) => Promise<Deleted>;

  /** Every Repayment the viewer received or sent. */
  repayments: () => Promise<ListedRepayment[]>;
  getRepayment: (repaymentId: string) => Promise<ListedRepayment>;
  addRepayment: (repayment: RepaymentRequest) => Promise<ListedRepayment>;
  editRepayment: (repaymentId: string, repayment: RepaymentRequest) => Promise<ListedRepayment>;
  deleteRepayment: (repaymentId: string) => Promise<Deleted>;

  /** A Traveler's Balance with the Conductor. */
  myBalance: () => Promise<MyBalance>;
  /** The viewer's line with each person they've shared money with. */
  myLines: () => Promise<Line[]>;
  /** The Conductor's side of the Trip's money. */
  dashboard: () => Promise<DashboardData>;

  /** The Stops and the Plans, asked for together. */
  itinerary: () => Promise<{ stops: Stop[]; plans: Plan[] }>;
  addStop: (stop: StopRequest) => Promise<Stop>;
  editStop: (stopId: string, stop: StopRequest) => Promise<Stop>;
  deleteStop: (stopId: string) => Promise<unknown>;
  deletingStop: (stopId: string) => Promise<Deleting>;
  saveGroupDetails: (stopId: string, details: GroupDetails) => Promise<Stop>;
  addPlan: (plan: PlanRequest) => Promise<Plan>;
  editPlan: (planId: string, plan: PlanRequest) => Promise<Plan>;
  deletePlan: (planId: string) => Promise<unknown>;
  deletingPlan: (planId: string) => Promise<Deleting>;

  notes: (target: NotesTarget) => NotesApi;

  checklist: () => Promise<Checklist>;
  addChecklistItem: (item: { text: string; shared: boolean }) => Promise<Item>;
  changeChecklistItem: (itemId: string, item: { text: string; shared: boolean; ticked: boolean }) => Promise<Item>;
  deleteChecklistItem: (itemId: string) => Promise<unknown>;
  addGroupItem: (item: { text: string }) => Promise<GroupItem>;
  changeGroupItem: (itemId: string, item: { text: string }) => Promise<GroupItem>;
  deleteGroupItem: (itemId: string) => Promise<unknown>;
  tickGroupItem: (itemId: string, ticked: boolean) => Promise<{ id: string; ticked: boolean }>;

  getForwarding: () => Promise<ForwardingState>;
  /** Turns forwarding on, or replaces the address with a new one. */
  newForwardingAddress: () => Promise<ForwardingState>;
  turnOffForwarding: () => Promise<ForwardingState>;
};

/** The whole client: who's signed in, their Trips, and the calls for one Trip. */
export type TripApi = {
  me: () => Promise<Me>;
  trips: () => Promise<TripSummary[]>;
  createTrip: (trip: NewTrip) => Promise<Trip>;
  trip: (tripId: string) => TripCalls;
};

/**
 * The client over HTTP, with the signed-in person's ID token on every request. With a preview's
 * Auth (previewing in api.ts), every request asks the API to answer as that Traveler would see it.
 */
export function tripApi(auth: Auth): TripApi {
  const get = <T>(path: string) => request<T>(auth, "GET", path);
  const send = <T>(method: "POST" | "PUT" | "PATCH", path: string, body: object) => request<T>(auth, method, path, body);
  const remove = <T = unknown>(path: string) => request<T>(auth, "DELETE", path);

  function trip(tripId: string): TripCalls {
    const base = `/api/trips/${encodeURIComponent(tripId)}`;
    const at = (...parts: string[]) => [base, ...parts.map(encodeURIComponent)].join("/");

    function notes(target: NotesTarget): NotesApi {
      const path = target.on === "trip" ? at("notes") : at(`${target.on}s`, target.id, "notes");
      return {
        list: () => get<Notes>(path),
        add: (note) => send<Note>("POST", path, note),
        edit: (noteId, note) => send<Note>("PUT", `${path}/${encodeURIComponent(noteId)}`, note),
        delete: (noteId) => remove(`${path}/${encodeURIComponent(noteId)}`),
      };
    }

    return {
      getTrip: () => get<Trip>(base),
      editTrip: (edit) => send<Trip>("PATCH", base, edit),

      addTraveler: (traveler) => send<Trip>("POST", at("travelers"), traveler),
      changeTraveler: (travelerId, change) => send<Trip>("PATCH", at("travelers", travelerId), change),
      deleteTraveler: (travelerId) => remove<Trip>(at("travelers", travelerId)),

      expenses: () => get<{ expenses: Expense[] }>(at("expenses")).then((answer) => answer.expenses),
      myExpenses: () => get<MyExpenses>(at("expenses")),
      getExpense: (expenseId) => get<Expense | TravelerExpense>(at("expenses", expenseId)),
      addExpense: (expense) => send<Expense>("POST", at("expenses"), expense),
      editExpense: (expenseId, expense) => send<Expense>("PUT", at("expenses", expenseId), expense),
      deleteExpense: (expenseId) => remove<Deleted>(at("expenses", expenseId)),
      splitExpense: (split) => send<{ shares: Share[] }>("POST", at("expenses", "split"), split).then((answer) => answer.shares),
      extractExpense: (extract) => send<Draft>("POST", at("expenses", "extract"), extract),

      drafts: () => get<{ drafts: ExpenseDraft[] }>(at("drafts")).then((answer) => answer.drafts),
      saveDraft: (draftId, expense) => send<Expense>("POST", at("drafts", draftId, "save"), expense),
      discardDraft: (draftId) => remove<Deleted>(at("drafts", draftId)),

      repayments: () => get<{ repayments: ListedRepayment[] }>(at("repayments")).then((answer) => answer.repayments),
      getRepayment: (repaymentId) => get<ListedRepayment>(at("repayments", repaymentId)),
      addRepayment: (repayment) => send<ListedRepayment>("POST", at("repayments"), repayment),
      editRepayment: (repaymentId, repayment) => send<ListedRepayment>("PUT", at("repayments", repaymentId), repayment),
      deleteRepayment: (repaymentId) => remove<Deleted>(at("repayments", repaymentId)),

      myBalance: () => get<MyBalance>(at("balance")),
      myLines: () => get<{ lines: Line[] }>(at("lines")).then((answer) => answer.lines),
      dashboard: () => get<DashboardData>(at("dashboard")),

      itinerary: () =>
        Promise.all([get<{ stops: Stop[] }>(at("stops")), get<{ plans: Plan[] }>(at("plans"))]).then(([{ stops }, { plans }]) => ({
          stops,
          plans,
        })),
      addStop: (stop) => send<Stop>("POST", at("stops"), stop),
      editStop: (stopId, stop) => send<Stop>("PUT", at("stops", stopId), stop),
      deleteStop: (stopId) => remove(at("stops", stopId)),
      deletingStop: (stopId) => get<Deleting>(at("stops", stopId, "deleting")),
      saveGroupDetails: (stopId, details) => send<Stop>("PUT", at("stops", stopId, "group-details"), details),
      addPlan: (plan) => send<Plan>("POST", at("plans"), plan),
      editPlan: (planId, plan) => send<Plan>("PUT", at("plans", planId), plan),
      deletePlan: (planId) => remove(at("plans", planId)),
      deletingPlan: (planId) => get<Deleting>(at("plans", planId, "deleting")),

      notes,

      checklist: () => get<Checklist>(at("checklist")),
      addChecklistItem: (item) => send<Item>("POST", at("checklist"), item),
      changeChecklistItem: (itemId, item) => send<Item>("PUT", at("checklist", itemId), item),
      deleteChecklistItem: (itemId) => remove(at("checklist", itemId)),
      addGroupItem: (item) => send<GroupItem>("POST", at("group-items"), item),
      changeGroupItem: (itemId, item) => send<GroupItem>("PUT", at("group-items", itemId), item),
      deleteGroupItem: (itemId) => remove(at("group-items", itemId)),
      tickGroupItem: (itemId, ticked) => send<{ id: string; ticked: boolean }>("PUT", at("group-items", itemId, "tick"), { ticked }),

      getForwarding: () => get<ForwardingState>(at("forwarding")),
      newForwardingAddress: () => send<ForwardingState>("POST", at("forwarding"), {}),
      turnOffForwarding: () => remove<ForwardingState>(at("forwarding")),
    };
  }

  return {
    me: () => get<Me>("/api/me"),
    trips: () => get<{ trips: TripSummary[] }>("/api/trips").then((answer) => answer.trips),
    createTrip: (trip) => send<Trip>("POST", "/api/trips", trip),
    trip,
  };
}

/**
 * One request to our API, its answer read as JSON. Throws SignedOut on 401, Refused with the API's
 * reason on 400 or 403 (and on 429 or 503 when the API gave one), NotFound on 404, and an Error
 * on any other failure. Exported only for api.ts, until #165 moves the last screens onto tripApi.
 */
export async function request<T>(auth: Auth, method: string, path: string, body?: object): Promise<T> {
  const token = await auth.idToken();
  if (!token) throw new SignedOut();
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (auth.previewAs) headers["x-preview-as"] = auth.previewAs;
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  if (response.status === 401) throw new SignedOut();
  if (response.status === 400 || response.status === 403) {
    const { error } = await response.json().catch(() => ({ error: "That didn't work." }));
    throw new Refused(error);
  }
  if (response.status === 429 || response.status === 503) {
    // Only with our API's own reason: a gateway's 429 or 503 has none, and gets the caller's "try again" message.
    const reason = await response.json().then((answer) => answer?.error, () => null);
    if (typeof reason === "string") throw new Refused(reason);
  }
  if (response.status === 404) throw new NotFound(`${method} ${path} answered 404`);
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
  return response.json() as Promise<T>;
}
