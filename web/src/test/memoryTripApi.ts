/*
 * The in-memory Trip client for web tests (#164, ADR 0013): the same functions as tripApi, over
 * arrays a test seeds and then reads back. Tests only: the demo stage uses the real API.
 *
 * It stores, it doesn't compute. Adds, edits, deletes and lists work on the arrays. Everything the
 * API works out (a Balance, lines, the Dashboard, a Traveler's Category totals, what a split gives
 * each Traveler) is whatever the test seeded in `derived`, and stays as seeded after a write: a
 * test that expects new figures after a write seeds them. Money is worked out once, on the backend
 * (ADR 0001); a copy of its rules here would drift from it.
 *
 * It checks no access rules and ignores preview: the API decides those, and its own tests cover them.
 */
import type { Checklist, GroupItem, Item } from "../Checklist";
import type { DashboardData } from "../Dashboard";
import type { Draft, Expense, ExpenseDraft, ExpenseRequest, MyExpenses, Share, TravelerExpenseRequest } from "../expenses";
import type { ForwardingState } from "../Forwarding";
import type { Me } from "../Home";
import type { Note, Notes } from "../PersonalNotes";
import type { Plan } from "../plans";
import type { Line, ListedRepayment, MyBalance, RepaymentRequest } from "../repayments";
import type { Stop } from "../stops";
import type { Trip, TripSummary } from "../trips";
import { type Deleting, NotFound, type NotesApi, type NotesTarget, type TripApi, type TripCalls } from "../tripApi";

/** An Expense as the fake stores it: what the app sent, kept so a test can check it, with an ID, a time and Shares. */
export type StoredExpense = Expense & Partial<{ evenAmong: string[] }>;

/** What the API works out rather than stores. Each is answered as seeded, before and after any write. */
export type Derived = {
  balance: MyBalance;
  lines: Line[];
  dashboard: DashboardData;
  myExpenses: MyExpenses;
  /** What splitExpense answers, and the Shares an Expense saved with an even split gets. */
  split: Share[];
  /** What extractExpense answers. */
  extracted: Draft;
  /** What deletingStop and deletingPlan answer. */
  deleting: Deleting;
};

/** One Trip's records. Every field but the Trip is optional, and empty when left out. */
export type TripSeed = {
  trip: Trip;
  expenses?: StoredExpense[];
  repayments?: ListedRepayment[];
  stops?: Stop[];
  plans?: Plan[];
  /** Personal Notes by where they are: "trip", "stop:<id>" or "plan:<id>". `you` is what the list says about the viewer. */
  notes?: { you?: Notes["you"]; on?: Record<string, Note[]> };
  checklist?: Omit<Checklist, "groupItems">;
  groupItems?: GroupItem[];
  drafts?: ExpenseDraft[];
  forwarding?: ForwardingState;
  derived?: Partial<Derived>;
};

/** One Trip's records as the fake holds them: a test reads these after a write, or changes `derived` before one. */
export type TripRecords = Required<Omit<TripSeed, "notes" | "derived">> & {
  notes: { you: Notes["you"]; on: Record<string, Note[]> };
  derived: Partial<Derived>;
};

export type FnName = keyof TripApi | keyof TripCalls | `notes.${keyof NotesApi}`;

export type MemoryTripApi = TripApi & {
  /** The records of one Trip, live: what a write stored, and what reads will answer. */
  records: (tripId: string) => TripRecords;
  /** The next call to that function, on any Trip, throws this error instead (Refused, NotFound, SignedOut, ...). */
  fail: (fn: FnName, error: Error) => void;
  /** The next call to that function, on any Trip, waits until the returned function is called: to see a screen mid-save. */
  hold: (fn: FnName) => () => void;
  /** Every call made, in order, with its arguments. Tests check writes through records; this is for the
   * calls that store nothing, splitExpense and extractExpense. */
  calls: { name: FnName; args: unknown[] }[];
};

const EMPTY_DASHBOARD: DashboardData = {
  totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 },
  travelers: [],
};

/** The time every write is stamped with. */
export const NOW = "2027-01-01T12:00:00+00:00";

export function memoryTripApi({ me = { email: "olivia@example.com", isConductor: true }, trips = [] }: { me?: Me; trips?: TripSeed[] } = {}): MemoryTripApi {
  const held = new Map<string, TripRecords>(trips.map((seed) => [seed.trip.id, recordsFrom(seed)]));
  const failures = new Map<FnName, Error>();
  const holds = new Map<FnName, Promise<void>>();
  const calls: MemoryTripApi["calls"] = [];
  let lastId = 0;
  const newId = (kind: string) => `${kind}-${++lastId}`;

  function recordsFrom(seed: TripSeed): TripRecords {
    return {
      trip: seed.trip,
      expenses: seed.expenses ?? [],
      repayments: seed.repayments ?? [],
      stops: seed.stops ?? [],
      plans: seed.plans ?? [],
      notes: { you: seed.notes?.you ?? { id: "", canWrite: true }, on: seed.notes?.on ?? {} },
      checklist: seed.checklist ?? { you: { id: "", canWrite: true, canManageGroupItems: true }, mine: [], shared: [] },
      groupItems: seed.groupItems ?? [],
      drafts: seed.drafts ?? [],
      forwarding: seed.forwarding ?? { address: null, receivesEmail: false },
      derived: seed.derived ?? {},
    };
  }

  /** Runs one call: logs it, waits if held, throws a planned failure, and answers a copy, a tick later, as the network would. */
  async function call<T>(name: FnName, args: unknown[], answer: () => T): Promise<T> {
    calls.push({ name, args });
    await Promise.resolve();
    const held = holds.get(name);
    if (held) {
      holds.delete(name);
      await held;
    }
    const failure = failures.get(name);
    if (failure) {
      failures.delete(name);
      throw failure;
    }
    const result = answer();
    return result === undefined ? result : structuredClone(result);
  }

  function records(tripId: string): TripRecords {
    const found = held.get(tripId);
    if (!found) throw new NotFound(`no Trip ${tripId}`);
    return found;
  }

  /** The one with that ID, or NotFound, as the API answers one that isn't there. */
  function find<T extends { id: string }>(list: T[], id: string): number {
    const at = list.findIndex((x) => x.id === id);
    if (at < 0) throw new NotFound(`no ${id}`);
    return at;
  }

  function seeded<K extends keyof Derived>(r: TripRecords, key: K, empty: Derived[K]): Derived[K] {
    return r.derived[key] ?? empty;
  }

  function trip(tripId: string): TripCalls {
    const r = () => records(tripId);
    const nameOf = (travelerId: string) =>
      (r().trip.travelers ?? []).find((t) => t.id === travelerId)?.name ?? r().trip.roster.find((t) => t.id === travelerId)?.name ?? "";

    /** The Expense an add or edit stores: what was sent, with the Shares it named, or for an even split the seeded ones. */
    function expenseFrom(id: string, sent: ExpenseRequest | TravelerExpenseRequest): StoredExpense {
      const shares =
        "shares" in sent ? sent.shares.map((s) => ({ ...s, name: nameOf(s.travelerId) })) : seeded(r(), "split", []);
      return { bookingRef: "", ...sent, id, lastUpdated: NOW, shares } as StoredExpense;
    }

    function repaymentFrom(id: string, sent: RepaymentRequest): ListedRepayment {
      return { ...sent, id, lastUpdated: NOW, name: nameOf(sent.travelerId) };
    }

    function notes(target: NotesTarget): NotesApi {
      const key = target.on === "trip" ? "trip" : `${target.on}:${target.id}`;
      const list = () => (r().notes.on[key] ??= []);
      return {
        list: () => call("notes.list", [target], () => ({ you: r().notes.you, notes: list() })),
        add: (note) =>
          call("notes.add", [target, note], () => {
            const you = r().notes.you;
            const added: Note = { id: newId("note"), authorId: you.id, authorName: nameOf(you.id), ...note, writtenAt: NOW, canEdit: true, canDelete: true };
            list().push(added);
            return added;
          }),
        edit: (noteId, note) =>
          call("notes.edit", [target, noteId, note], () => {
            const at = find(list(), noteId);
            list()[at] = { ...list()[at], ...note };
            return list()[at];
          }),
        delete: (noteId) => call("notes.delete", [target, noteId], () => void list().splice(find(list(), noteId), 1)),
      };
    }

    return {
      getTrip: () => call("getTrip", [], () => r().trip),
      editTrip: (edit) => call("editTrip", [edit], () => (r().trip = { ...r().trip, ...edit })),

      addTraveler: (traveler) =>
        call("addTraveler", [traveler], () => {
          const added = { id: newId("traveler"), ...traveler, isConductor: false, active: true, signIn: traveler.email ? "notSignedIn" : "noEmail" } as const;
          r().trip = { ...r().trip, travelers: [...(r().trip.travelers ?? []), added] };
          return r().trip;
        }),
      changeTraveler: (travelerId, change) =>
        call("changeTraveler", [travelerId, change], () => {
          const travelers = [...(r().trip.travelers ?? [])];
          const at = find(travelers, travelerId);
          travelers[at] = { ...travelers[at], ...change };
          return (r().trip = { ...r().trip, travelers });
        }),
      deleteTraveler: (travelerId) =>
        call("deleteTraveler", [travelerId], () => {
          const travelers = [...(r().trip.travelers ?? [])];
          travelers.splice(find(travelers, travelerId), 1);
          return (r().trip = { ...r().trip, travelers });
        }),

      expenses: () => call("expenses", [], () => r().expenses),
      myExpenses: () => call("myExpenses", [], () => seeded(r(), "myExpenses", { expenses: [], byCategory: [] })),
      getExpense: (expenseId) => call("getExpense", [expenseId], () => r().expenses[find(r().expenses, expenseId)]),
      addExpense: (sent) =>
        call("addExpense", [sent], () => {
          const added = expenseFrom(newId("expense"), sent);
          r().expenses.unshift(added);
          return added;
        }),
      editExpense: (expenseId, sent) =>
        call("editExpense", [expenseId, sent], () => (r().expenses[find(r().expenses, expenseId)] = expenseFrom(expenseId, sent))),
      deleteExpense: (expenseId) =>
        call("deleteExpense", [expenseId], () => {
          r().expenses.splice(find(r().expenses, expenseId), 1);
          return { deleted: expenseId };
        }),
      splitExpense: (split) => call("splitExpense", [split], () => seeded(r(), "split", [])),
      extractExpense: (extract) =>
        call("extractExpense", [extract], () => {
          const extracted = r().derived.extracted;
          if (!extracted) throw new Error("extractExpense: seed derived.extracted");
          return extracted;
        }),

      drafts: () => call("drafts", [], () => r().drafts),
      saveDraft: (draftId, sent) =>
        call("saveDraft", [draftId, sent], () => {
          r().drafts.splice(find(r().drafts, draftId), 1);
          const added = expenseFrom(newId("expense"), sent);
          r().expenses.unshift(added);
          return added;
        }),
      discardDraft: (draftId) =>
        call("discardDraft", [draftId], () => {
          r().drafts.splice(find(r().drafts, draftId), 1);
          return { deleted: draftId };
        }),

      repayments: () => call("repayments", [], () => r().repayments),
      getRepayment: (repaymentId) => call("getRepayment", [repaymentId], () => r().repayments[find(r().repayments, repaymentId)]),
      addRepayment: (sent) =>
        call("addRepayment", [sent], () => {
          const added = repaymentFrom(newId("repayment"), sent);
          r().repayments.unshift(added);
          return added;
        }),
      editRepayment: (repaymentId, sent) =>
        call("editRepayment", [repaymentId, sent], () => (r().repayments[find(r().repayments, repaymentId)] = repaymentFrom(repaymentId, sent))),
      deleteRepayment: (repaymentId) =>
        call("deleteRepayment", [repaymentId], () => {
          r().repayments.splice(find(r().repayments, repaymentId), 1);
          return { deleted: repaymentId };
        }),

      myBalance: () =>
        call("myBalance", [], () => {
          const balance = r().derived.balance;
          // The API answers the Conductor not-found: their lines are on the Dashboard.
          if (!balance) throw new NotFound("myBalance: seed derived.balance");
          return balance;
        }),
      myLines: () => call("myLines", [], () => seeded(r(), "lines", [])),
      dashboard: () => call("dashboard", [], () => seeded(r(), "dashboard", EMPTY_DASHBOARD)),

      itinerary: () => call("itinerary", [], () => ({ stops: r().stops, plans: r().plans })),
      addStop: (sent) =>
        call("addStop", [sent], () => {
          const added: Stop = { ...sent, id: newId("stop"), groupDetails: {} };
          r().stops.push(added);
          return added;
        }),
      editStop: (stopId, sent) =>
        call("editStop", [stopId, sent], () => {
          const at = find(r().stops, stopId);
          return (r().stops[at] = { ...r().stops[at], ...sent });
        }),
      deleteStop: (stopId) => call("deleteStop", [stopId], () => void r().stops.splice(find(r().stops, stopId), 1)),
      deletingStop: (stopId) => call("deletingStop", [stopId], () => seeded(r(), "deleting", { personalNotes: 0 })),
      saveGroupDetails: (stopId, groupDetails) =>
        call("saveGroupDetails", [stopId, groupDetails], () => {
          const at = find(r().stops, stopId);
          return (r().stops[at] = { ...r().stops[at], groupDetails });
        }),
      addPlan: (sent) =>
        call("addPlan", [sent], () => {
          const added: Plan = { ...sent, id: newId("plan") };
          r().plans.push(added);
          return added;
        }),
      editPlan: (planId, sent) =>
        call("editPlan", [planId, sent], () => {
          const at = find(r().plans, planId);
          return (r().plans[at] = { ...r().plans[at], ...sent });
        }),
      deletePlan: (planId) => call("deletePlan", [planId], () => void r().plans.splice(find(r().plans, planId), 1)),
      deletingPlan: (planId) => call("deletingPlan", [planId], () => seeded(r(), "deleting", { personalNotes: 0 })),

      notes,

      checklist: () => call("checklist", [], () => ({ ...r().checklist, groupItems: r().groupItems })),
      addChecklistItem: (item) =>
        call("addChecklistItem", [item], () => {
          const added: Item = { id: newId("item"), ...item, ticked: false };
          r().checklist.mine.push(added);
          return added;
        }),
      changeChecklistItem: (itemId, item) =>
        call("changeChecklistItem", [itemId, item], () => (r().checklist.mine[find(r().checklist.mine, itemId)] = { id: itemId, ...item })),
      // Your own item, or (by the Conductor) someone else's Shared one.
      deleteChecklistItem: (itemId) =>
        call("deleteChecklistItem", [itemId], () => {
          const { mine, shared } = r().checklist;
          if (mine.some((i) => i.id === itemId)) mine.splice(find(mine, itemId), 1);
          else shared.splice(find(shared, itemId), 1);
        }),
      addGroupItem: (item) =>
        call("addGroupItem", [item], () => {
          const added: GroupItem = { id: newId("group-item"), ...item, ticked: false };
          r().groupItems.push(added);
          return added;
        }),
      changeGroupItem: (itemId, item) =>
        call("changeGroupItem", [itemId, item], () => {
          const at = find(r().groupItems, itemId);
          return (r().groupItems[at] = { ...r().groupItems[at], ...item });
        }),
      deleteGroupItem: (itemId) => call("deleteGroupItem", [itemId], () => void r().groupItems.splice(find(r().groupItems, itemId), 1)),
      tickGroupItem: (itemId, ticked) =>
        call("tickGroupItem", [itemId, ticked], () => {
          const at = find(r().groupItems, itemId);
          r().groupItems[at] = { ...r().groupItems[at], ticked };
          return { id: itemId, ticked };
        }),

      getForwarding: () => call("getForwarding", [], () => r().forwarding),
      newForwardingAddress: () =>
        call("newForwardingAddress", [], () => (r().forwarding = { ...r().forwarding, address: `${newId("trip")}@forward.example.com` })),
      turnOffForwarding: () => call("turnOffForwarding", [], () => (r().forwarding = { ...r().forwarding, address: null })),
    };
  }

  return {
    me: () => call("me", [], () => me),
    trips: () =>
      call("trips", [], (): TripSummary[] => [...held.values()].map(({ trip: { id, name, startDate, endDate } }) => ({ id, name, startDate, endDate }))),
    createTrip: (sent) =>
      call("createTrip", [sent], () => {
        const { name, startDate, endDate, howToPay, currency = "USD", conductorName } = sent;
        // The Conductor is the Trip's first Traveler, under the name they gave.
        const travelers = conductorName
          ? [{ id: newId("traveler"), name: conductorName, email: me.email, isConductor: true, active: true, signIn: "signedIn" as const }]
          : [];
        const roster = travelers.map(({ id, name }) => ({ id, name }));
        const created: Trip = { id: newId("trip"), name, startDate, endDate, howToPay, currency, roster, viewer: { isConductor: true, travelerId: travelers[0]?.id ?? "", canWrite: true }, travelers };
        // Newest first, as the API lists them.
        const before = [...held];
        held.clear();
        held.set(created.id, recordsFrom({ trip: created }));
        for (const [id, records] of before) held.set(id, records);
        return created;
      }),
    trip,
    records,
    fail: (fn, error) => void failures.set(fn, error),
    hold: (fn) => {
      let release = () => {};
      holds.set(fn, new Promise<void>((resolve) => (release = resolve)));
      return () => release();
    },
    calls,
  };
}

/** The calls for one Trip, as TripView hands them to its screens. */
export function tripFor(api: TripApi, tripId: string): TripCalls {
  return api.trip(tripId);
}
