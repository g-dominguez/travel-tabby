import { type FormEvent, useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, NotFound, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { CategoryGroups } from "./CategoryGroups";
import {
  CATEGORIES,
  type Draft,
  type Expense,
  type ExpenseDraft,
  type ExpenseRequest,
  type ExtractRequest,
  type Found,
  formatAmount,
  parseAmount,
  SAMPLES,
  type Share,
  type SplitRequest,
} from "./expenses";
import type { Plan } from "./plans";
import type { Stop } from "./stops";
import { formatDate, formatDay, formatMoment, type RosterTraveler, type Trip } from "./trips";
import {
  card,
  fieldLabel,
  hint,
  input,
  label,
  Loading,
  primaryButton,
  Problem,
  secondaryButton,
  smallButton,
  textButton,
} from "./ui";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /** editing: "new" while adding an Expense, or the ID of the one being edited.
   * reviewing: the ID of the Expense Draft open in the form. */
  | { kind: "ok"; expenses: Expense[]; editing: string | null; reviewing?: string };

/**
 * The Conductor's Expenses tab: every Expense, with all of its Shares and its private note, behind
 * the same Category chips as a Traveler's. Each Category's heading adds up its Expenses' totals.
 * Adding or editing one shows its form in place of the list.
 */
export function Expenses({
  auth,
  trip,
  onSignedOut,
  onChanged,
}: {
  auth: Auth;
  trip: Trip;
  onSignedOut: () => void;
  /** After an Expense is added, edited or deleted: the Dashboard's figures have changed. */
  onChanged: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const headingId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const path = `/api/trips/${trip.id}/expenses`;
  const travelers = trip.travelers ?? [];
  const [drafts, setDrafts] = useState<ExpenseDraft[]>([]);
  const [showDrafts, setShowDrafts] = useState(false);
  /** Bumped after a draft is saved or discarded, to load the drafts again: the others' duplicate warnings may have changed. */
  const [draftsChanged, setDraftsChanged] = useState(0);
  /** The Trip's Stops and Plans, for the form's "For a Stop or Plan" picker. null until loaded, or if they couldn't be. */
  const [itinerary, setItinerary] = useState<{ stops: Stop[]; plans: Plan[] } | null>(null);

  useEffect(() => {
    // The picker is extra: if the itinerary can't be loaded, Expenses still save, keeping any link they had.
    Promise.all([apiGet<{ stops: Stop[] }>(auth, `/api/trips/${trip.id}/stops`), apiGet<{ plans: Plan[] }>(auth, `/api/trips/${trip.id}/plans`)])
      .then(([{ stops }, { plans }]) => setItinerary({ stops, plans }))
      .catch(() => setItinerary(null));
  }, [auth, trip.id]);

  useEffect(() => {
    apiGet<{ expenses: Expense[] }>(auth, path)
      .then(({ expenses }) => setState({ kind: "ok", expenses, editing: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  useEffect(() => {
    // Drafts are extra: if they can't be loaded, the Expenses still show, and they're there next time.
    apiGet<{ drafts: ExpenseDraft[] }>(auth, `/api/trips/${trip.id}/drafts`)
      .then(({ drafts }) => setDrafts(drafts))
      .catch(() => setDrafts([]));
  }, [auth, trip.id, draftsChanged]);

  if (state.kind === "loading") return <Loading>Loading Expenses…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load the Expenses.</Problem>;

  const { expenses, editing } = state;
  const show = (next: Expense[]) => {
    setState({ kind: "ok", expenses: newestFirst(next), editing: null });
    onChanged();
  };
  const editingExpense = expenses.find((e) => e.id === editing);
  const reviewing = drafts.find((d) => d.id === state.reviewing);

  async function save(request: ExpenseRequest) {
    if (editingExpense) {
      const saved = await apiSend<Expense>(auth, "PUT", `${path}/${editingExpense.id}`, request);
      show(expenses.map((e) => (e.id === saved.id ? saved : e)));
    } else {
      show([await apiSend<Expense>(auth, "POST", path, request), ...expenses]);
    }
  }

  /** Save the draft being reviewed: the API makes the Expense and deletes the draft together. */
  async function saveDraft(draft: ExpenseDraft, request: ExpenseRequest) {
    const saved = await draftGone(apiSend<Expense>(auth, "POST", `/api/trips/${trip.id}/drafts/${draft.id}/save`, request));
    setDrafts(drafts.filter((d) => d.id !== draft.id));
    setDraftsChanged((n) => n + 1);
    show([saved, ...expenses]);
  }

  /** Discard the draft being reviewed. */
  async function discardDraft(draft: ExpenseDraft) {
    await draftGone(apiDelete(auth, `/api/trips/${trip.id}/drafts/${draft.id}`));
    setDrafts(drafts.filter((d) => d.id !== draft.id));
    setDraftsChanged((n) => n + 1);
    if (state.kind === "ok") setState({ ...state, reviewing: undefined });
  }

  async function splitOf(request: SplitRequest): Promise<Share[]> {
    const body = editingExpense ? { ...request, expenseId: editingExpense.id } : request;
    return (await apiSend<{ shares: Share[] }>(auth, "POST", `${path}/split`, body)).shares;
  }

  async function readConfirmation(request: ExtractRequest): Promise<Draft> {
    return apiSend<Draft>(auth, "POST", `${path}/extract`, request);
  }

  async function remove(expense: Expense) {
    if (!window.confirm(`Delete ${expense.description}? Its Shares go too.`)) return;
    setProblem(null);
    try {
      await apiDelete(auth, `${path}/${expense.id}`);
      show(expenses.filter((e) => e.id !== expense.id));
    } catch (error) {
      if (error instanceof SignedOut) return onSignedOut();
      setProblem(error instanceof Refused ? error.message : "Couldn't delete right now. Try again in a minute.");
    }
  }

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">
        Expenses
      </h2>
      {reviewing ? (
        <ExpenseForm
          key={`draft-${reviewing.id}`}
          travelers={travelers}
          fromDraft={reviewing}
          splitOf={splitOf}
          linkable={itinerary && linkable(itinerary, expenses)}
          onSubmit={(request) => saveDraft(reviewing, request)}
          onDiscard={() => discardDraft(reviewing)}
          onCancel={() => setState({ ...state, reviewing: undefined })}
        />
      ) : editing ? (
        <ExpenseForm
          key={editing}
          travelers={travelers}
          initial={editingExpense}
          splitOf={splitOf}
          linkable={itinerary && linkable(itinerary, expenses, editingExpense)}
          // Only when adding: an Expense being edited already has its details.
          readConfirmation={editingExpense ? undefined : readConfirmation}
          // The demo also offers samples, for visitors with no confirmation email of their own to paste.
          samples={auth.demoUsers ? SAMPLES : undefined}
          onSubmit={save}
          onCancel={() => setState({ ...state, editing: null })}
        />
      ) : (
        <>
          <button
            type="button"
            onClick={() => setState({ ...state, editing: "new" })}
            className={`mb-4 w-full ${primaryButton}`}
          >
            Add an Expense
          </button>
          {drafts.length > 0 && (
            <DraftList
              drafts={drafts}
              open={showDrafts}
              onToggle={() => setShowDrafts(!showDrafts)}
              onReview={(draft) => setState({ ...state, reviewing: draft.id })}
            />
          )}
          {problem && <Problem className="mb-4">{problem}</Problem>}
          <CategoryGroups
            expenses={expenses}
            subtotal={(_, inCategory) => inCategory.reduce((sum, e) => sum + e.total, 0)}
            totalName="Total"
            nothingYet="No Expenses yet."
            renderExpense={(expense) => (
              <ExpenseRow
                key={expense.id}
                expense={expense}
                travelers={travelers}
                onEdit={() => setState({ ...state, editing: expense.id })}
                onDelete={() => remove(expense)}
              />
            )}
          />
        </>
      )}
    </section>
  );
}

/** "N drafts to review", opening to the list of them, newest first as the API lists them. */
function DraftList({
  drafts,
  open,
  onToggle,
  onReview,
}: {
  drafts: ExpenseDraft[];
  open: boolean;
  onToggle: () => void;
  onReview: (draft: ExpenseDraft) => void;
}) {
  return (
    <div className="mb-4 rounded-2xl bg-white p-4">
      <button type="button" aria-expanded={open} onClick={onToggle} className="w-full text-left text-sm font-bold text-accent-text">
        {drafts.length} {drafts.length === 1 ? "draft" : "drafts"} to review
      </button>
      {open && (
        <ul className="mt-2 space-y-2">
          {drafts.map((draft) => (
            <li key={draft.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {draftName(draft)}
                <span className="block text-xs text-muted">Forwarded {formatMoment(draft.receivedAt)}</span>
              </span>
              <button
                type="button"
                aria-label={`Review ${draftName(draft)}`}
                onClick={() => onReview(draft)}
                className={smallButton}
              >
                Review
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Above a draft's form: the email it came from, anything about the email as a whole, and a possible duplicate. */
function DraftNotes({ draft }: { draft: ExpenseDraft }) {
  const duplicate = draft.duplicateOf;
  return (
    <>
      <p className={hint}>Forwarded email: “{draft.subject}”</p>
      {draft.flags.map((flag) => (
        <Problem key={flag}>{flag}</Problem>
      ))}
      {duplicate && (
        // Only a warning: one booking can rightly make two charges, such as a deposit and then the balance.
        <p className="mt-2 text-sm font-semibold text-accent-text">
          Looks like {duplicate.kind === "expense" ? "Expense" : "the draft"} ‘{duplicate.description}’ (same booking
          reference)
        </p>
      )}
    </>
  );
}

/** A request about a draft, where not-found means the draft is gone: trying again would never work. */
async function draftGone<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof NotFound) throw new Refused(DRAFT_GONE);
    throw error;
  }
}

const DRAFT_GONE = "This draft is gone: it was already saved or discarded, or it expired. Reload to see the Expenses.";

/** What to call a draft: its description, or the email's subject when none could be read. */
function draftName(draft: ExpenseDraft): string {
  return draft.fields.description.value ?? draft.subject;
}

/** The order the API lists them in: newest charge first, then most recently updated. */
/** A Stop or Plan the form can link an Expense to. value is "stop:<id>" or "plan:<id>". */
type Linkable = { value: string; name: string; taken: boolean };

/** The Stops, then the Plans, the form offers. One already linked to another Expense is offered
 * but can't be picked: a Stop or Plan has one Expense at most (ADR 0008), and the API refuses a second. */
function linkable(itinerary: { stops: Stop[]; plans: Plan[] }, expenses: Expense[], editing?: Expense): { stops: Linkable[]; plans: Linkable[] } {
  const others = expenses.filter((e) => e.id !== editing?.id);
  const stops = [...itinerary.stops].sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
  const plans = [...itinerary.plans].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
  return {
    stops: stops.map((s) => ({ value: `stop:${s.id}`, name: s.name, taken: others.some((e) => e.stopId === s.id) })),
    plans: plans.map((p) => ({ value: `plan:${p.id}`, name: `${p.title}, ${formatDay(p.date)}`, taken: others.some((e) => e.planId === p.id) })),
  };
}

/** An Expense's link as the picker's value: "stop:<id>", "plan:<id>", or "" for none. */
function linkOf(expense?: Expense): string {
  if (expense?.stopId) return `stop:${expense.stopId}`;
  if (expense?.planId) return `plan:${expense.planId}`;
  return "";
}

/** The picker's value as the request's stopId or planId (neither for "None"). */
function linkRequest(value: string): { stopId: string } | { planId: string } | Record<string, never> {
  const [kind, id] = [value.slice(0, 5), value.slice(5)];
  if (kind === "stop:") return { stopId: id };
  if (kind === "plan:") return { planId: id };
  return {};
}

function newestFirst(expenses: Expense[]): Expense[] {
  const key = (e: Expense) => `${e.dateCharged} ${e.lastUpdated}`;
  return [...expenses].sort((a, b) => key(b).localeCompare(key(a)));
}

function ExpenseRow({
  expense,
  travelers,
  onEdit,
  onDelete,
}: {
  expense: Expense;
  travelers: RosterTraveler[];
  onEdit: () => void;
  onDelete: () => void;
}) {
  const deactivated = new Set(travelers.filter((t) => !t.active).map((t) => t.id));
  return (
    <li aria-label={expense.description} className="rounded-2xl bg-white p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{expense.description}</p>
          <p className="text-xs text-muted">
            {expense.category} · charged {formatDate(expense.dateCharged)}
          </p>
        </div>
        <span className="shrink-0 font-mono font-bold tabular-nums">{formatAmount(expense.total)}</span>
      </div>
      <ul aria-label={`Shares of ${expense.description}`} className="mt-3 space-y-1 border-t border-line pt-3">
        {expense.shares.map((share) => (
          <li key={share.travelerId} className="flex justify-between gap-3">
            <span>
              {share.name}
              {deactivated.has(share.travelerId) && <span className="text-muted"> (deactivated)</span>}
            </span>
            <span className="font-mono tabular-nums">{formatAmount(share.amount)}</span>
          </li>
        ))}
      </ul>
      {expense.bookingRef && <BookingRef value={expense.bookingRef} />}
      {expense.privateNote && (
        <p className="mt-2 whitespace-pre-wrap rounded-xl bg-bg px-3 py-2 text-muted">Private note: {expense.privateNote}</p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <p className="flex-1 text-xs text-muted">Updated {formatMoment(expense.lastUpdated)}</p>
        <button type="button" aria-label={`Edit ${expense.description}`} onClick={onEdit} className={smallButton}>
          Edit
        </button>
        <button type="button" aria-label={`Delete ${expense.description}`} onClick={onDelete} className={smallButton}>
          Delete
        </button>
      </div>
    </li>
  );
}

/** A booking link becomes a link only if it's a web address. Anything else, such as a
 * "javascript:" address that would run code when tapped, is shown as plain text. */
export function BookingRef({ value }: { value: string }) {
  const isWebAddress = /^https?:\/\//i.test(value);
  return (
    <p className="mt-1 break-all text-sm">
      {isWebAddress ? (
        <a href={value} target="_blank" rel="noopener noreferrer" className="text-accent-text underline">
          {value}
        </a>
      ) : (
        value
      )}
    </p>
  );
}

/**
 * Add an Expense, or edit one (initial). A new Expense starts split evenly among
 * every active Traveler. An edit starts from its saved Shares as custom amounts,
 * so changing its description never re-splits it.
 */
function ExpenseForm({
  travelers,
  initial,
  fromDraft,
  splitOf,
  linkable,
  readConfirmation,
  samples,
  onSubmit,
  onDiscard,
  onCancel,
}: {
  travelers: RosterTraveler[];
  /** The Stops and Plans it can be linked to. null when they couldn't be loaded: then no picker, and an edit keeps its link. */
  linkable: { stops: Linkable[]; plans: Linkable[] } | null;
  initial?: Expense;
  /** An Expense Draft being reviewed: the form starts filled from it, as a paste fills it, but with nobody ticked. */
  fromDraft?: ExpenseDraft;
  /** Asks the API what each Traveler would owe, saving nothing. */
  splitOf: (request: SplitRequest) => Promise<Share[]>;
  /** Has the API read a Booking Confirmation into values for this form, saving nothing. None when editing. */
  readConfirmation?: (request: ExtractRequest) => Promise<Draft>;
  /** On the demo, the sample confirmations offered in place of a text box. */
  samples?: readonly { name: string; label: string }[];
  onSubmit: (request: ExpenseRequest) => Promise<void>;
  /** Only when reviewing a draft: delete it (once the Conductor has confirmed). */
  onDiscard?: () => Promise<void>;
  onCancel: () => void;
}) {
  const saved = new Map(initial?.shares.map((s) => [s.travelerId, s.amount]));
  // New Shares only go to active Travelers; a deactivated one keeps a Share they already had.
  const choosable = travelers.filter((t) => t.active || saved.has(t.id));
  // A draft is reviewed later and with less attention than a paste, so nobody is ticked until the
  // Conductor says who's in: splitting among the wrong people is the mistake drafts must not make (ADR 0007).
  const [included, setIncluded] = useState(
    () => new Set(initial ? saved.keys() : fromDraft ? [] : choosable.map((t) => t.id)),
  );
  const [custom, setCustom] = useState(Boolean(initial));
  const read = fromDraft?.fields;
  const [description, setDescription] = useState(initial?.description ?? read?.description.value ?? "");
  const [dateCharged, setDateCharged] = useState(initial?.dateCharged ?? read?.dateCharged.value ?? "");
  const [total, setTotal] = useState(
    initial ? formatAmount(initial.total) : read?.total.value != null ? formatAmount(read.total.value) : "",
  );
  const [category, setCategory] = useState<string>(initial?.category ?? read?.category.value ?? CATEGORIES[0]);
  /** A new Expense's Category shows the first one until someone picks: until then it counts as empty. */
  const [categoryChosen, setCategoryChosen] = useState(Boolean(initial) || read?.category.value != null);
  const [bookingRef, setBookingRef] = useState(initial?.bookingRef ?? read?.bookingRef.value ?? "");
  const [link, setLink] = useState(linkOf(initial));
  /** What the last Booking Confirmation read said, kept to show beside each field. */
  const [draft, setDraft] = useState<Draft | null>(fromDraft ? { ...fromDraft.fields, flags: fromDraft.flags } : null);
  /** What's typed in each Traveler's custom amount box, by Traveler ID. */
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries([...saved].map(([id, amount]) => [id, formatAmount(amount)])),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notesId = useId();
  const partySize = draft?.partySize.value ?? null;
  const sharers = choosable.filter((t) => included.has(t.id));
  const mismatch = custom ? customMismatch(parseAmount(total), sharers.map((t) => parseAmount(amounts[t.id] ?? ""))) : null;
  const owed = useOwed(mismatch ? null : splitRequest(parseAmount(total), sharers, custom ? amounts : null), splitOf);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const cents = parseAmount(total);
    if (cents === null) return setProblem("Total must be an amount like 12.50");
    let split: { evenAmong: string[] } | { shares: { travelerId: string; amount: number }[] };
    if (custom) {
      const shares = [];
      for (const traveler of sharers) {
        const amount = parseAmount(amounts[traveler.id] ?? "");
        if (amount === null) return setProblem(`${traveler.name}'s amount must be an amount like 12.50`);
        shares.push({ travelerId: traveler.id, amount });
      }
      if (mismatch) return setProblem(null); // already shown, and kept up to date as amounts change
      split = { shares };
    } else {
      split = { evenAmong: sharers.map((t) => t.id) };
    }
    setProblem(null);
    setBusy(true);
    try {
      await onSubmit({
        description: text("description"),
        dateCharged: text("dateCharged"),
        total: cents,
        category: text("category"),
        bookingRef: text("bookingRef"),
        privateNote: text("privateNote"),
        ...linkRequest(link),
        ...split,
      });
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      setBusy(false);
    }
  }

  /** Fill only the empty fields. Where the confirmation disagrees with something typed, its
   * notes say so ("Confirmation says: …") and the typed value stays. */
  function fillFrom(read: Draft) {
    setDraft(read);
    const { description: d, dateCharged: date, total: t, category: c, bookingRef: ref } = read;
    if (!description.trim() && d.value !== null) setDescription(d.value);
    if (!dateCharged && date.value !== null) setDateCharged(date.value);
    if (!total.trim() && t.value !== null) setTotal(formatAmount(t.value));
    if (!categoryChosen && c.value !== null) {
      setCategory(c.value);
      setCategoryChosen(true);
    }
    if (!bookingRef.trim() && ref.value !== null) setBookingRef(ref.value);
  }

  async function discard() {
    if (!window.confirm("Discard this draft? No Expense is made from it.")) return;
    setProblem(null);
    setBusy(true);
    try {
      await onDiscard!(); // the form closes
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't discard right now. Try again in a minute.");
      setBusy(false);
    }
  }

  function toggle(id: string) {
    const next = new Set(included);
    if (!next.delete(id)) next.add(id);
    setIncluded(next);
  }

  return (
    <form onSubmit={submit} className={card}>
      <h3 className="text-lg font-bold">{initial ? "Edit Expense" : fromDraft ? "Review draft" : "New Expense"}</h3>
      {fromDraft && <DraftNotes draft={fromDraft} />}
      {readConfirmation && <FillFromConfirmation read={readConfirmation} samples={samples} onRead={fillFrom} />}
      <label className={`mt-4 ${fieldLabel}`}>
        Description
        <input
          name="description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={200}
          aria-describedby={`${notesId}-description`}
          className={input}
        />
      </label>
      <FieldNotes id={`${notesId}-description`} found={draft?.description} differs={description.trim() !== draft?.description.value} />
      <label className={`mt-4 ${fieldLabel}`}>
        Date charged
        <input
          name="dateCharged"
          type="date"
          value={dateCharged}
          onChange={(event) => setDateCharged(event.target.value)}
          aria-describedby={`${notesId}-dateCharged`}
          className={input}
        />
      </label>
      <FieldNotes
        id={`${notesId}-dateCharged`}
        found={draft?.dateCharged}
        differs={dateCharged !== draft?.dateCharged.value}
        shown={formatDate}
      />
      <label className={`mt-4 ${fieldLabel}`}>
        Total
        <input
          value={total}
          onChange={(event) => setTotal(event.target.value)}
          inputMode="decimal"
          autoComplete="off"
          aria-describedby={`${notesId}-total`}
          className={input}
        />
      </label>
      <FieldNotes
        id={`${notesId}-total`}
        found={draft?.total}
        differs={parseAmount(total) !== draft?.total.value}
        shown={formatAmount}
        // The total's currency has no field of its own: a currency flag ("Not the Trip Currency") belongs here.
        alsoFlag={draft?.currency.flag}
      />
      {owed && <p className={hint}>{owedLine(owed, travelers)}</p>}
      <label className={`mt-4 ${fieldLabel}`}>
        Category
        <select
          name="category"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setCategoryChosen(true);
          }}
          aria-describedby={`${notesId}-category`}
          className={input}
        >
          {CATEGORIES.map((category) => (
            <option key={category}>{category}</option>
          ))}
        </select>
      </label>
      <FieldNotes id={`${notesId}-category`} found={draft?.category} differs={category !== draft?.category.value} />
      <label className={`mt-4 ${fieldLabel}`}>
        Booking link or reference
        <input
          name="bookingRef"
          value={bookingRef}
          onChange={(event) => setBookingRef(event.target.value)}
          maxLength={1000}
          autoComplete="off"
          aria-describedby={`${notesId}-bookingRef`}
          className={input}
        />
      </label>
      <FieldNotes id={`${notesId}-bookingRef`} found={draft?.bookingRef} differs={bookingRef.trim() !== draft?.bookingRef.value} />
      {linkable && (linkable.stops.length > 0 || linkable.plans.length > 0) && (
        <label className={`mt-4 ${fieldLabel}`}>
          For a Stop or Plan (optional)
          <select value={link} onChange={(event) => setLink(event.target.value)} className={input}>
            <option value="">None</option>
            {(["Stops", "Plans"] as const).map((group) => {
              const choices = group === "Stops" ? linkable.stops : linkable.plans;
              return (
                choices.length > 0 && (
                  <optgroup key={group} label={group}>
                    {choices.map((choice) => (
                      <option key={choice.value} value={choice.value} disabled={choice.taken}>
                        {choice.taken ? `${choice.name} (has an Expense)` : choice.name}
                      </option>
                    ))}
                  </optgroup>
                )
              );
            })}
          </select>
        </label>
      )}
      <label className={`mt-4 ${fieldLabel}`}>
        Private note (only you see this)
        <textarea name="privateNote" defaultValue={initial?.privateNote} maxLength={2000} rows={2} className={input} />
      </label>

      {/* The divider is on a wrapper: a legend sits on its fieldset's border instead of below it. */}
      <div className="mt-5 border-t border-line pt-4">
        <fieldset>
          <legend className={label}>Who it's for</legend>
          {fromDraft && (
            <button
              type="button"
              onClick={() => setIncluded(new Set(choosable.filter((t) => t.active).map((t) => t.id)))}
              className={`mt-2 ${smallButton}`}
            >
              Tick everyone
            </button>
          )}
          {choosable.map((traveler) => (
            <div key={traveler.id} className="mt-2 flex min-h-10 items-center gap-2 text-sm">
              <label className="flex flex-1 items-center gap-3">
                <input
                  type="checkbox"
                  checked={included.has(traveler.id)}
                  onChange={() => toggle(traveler.id)}
                  className="h-5 w-5 accent-brand"
                />
                {traveler.active ? traveler.name : `${traveler.name} (deactivated)`}
              </label>
              {custom && included.has(traveler.id) && (
                <input
                  aria-label={`Amount for ${traveler.name}`}
                  value={amounts[traveler.id] ?? ""}
                  onChange={(event) => setAmounts({ ...amounts, [traveler.id]: event.target.value })}
                  inputMode="decimal"
                  autoComplete="off"
                  className="w-28 rounded-xl border border-line bg-white px-3 py-2 text-right font-mono tabular-nums focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
              )}
            </div>
          ))}
          <label className="mt-3 flex items-center gap-3 text-sm font-semibold">
            <input type="checkbox" checked={custom} onChange={() => setCustom(!custom)} className="h-5 w-5 accent-brand" />
            Custom amounts
          </label>
          <p className={hint}>
            {custom
              ? "Set what each ticked Traveler owes. Together they must add up to the total."
              : "Split evenly among everyone ticked. Leftover cents go to the Conductor's Share."}
          </p>
          {mismatch && <Problem className="mt-2">{mismatch}</Problem>}
          {partySize !== null && partySize !== sharers.length && (
            // Only a warning: who's splitting is the Conductor's call, and the ticks never change by themselves.
            <p className="mt-2 text-sm font-semibold text-accent-text">
              Confirmation says {partySize} {partySize === 1 ? "person" : "people"}, {sharers.length} ticked
            </p>
          )}
        </fieldset>
      </div>

      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex items-center gap-2">
        <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
          Save Expense
        </button>
        {onDiscard && (
          <button type="button" disabled={busy} onClick={discard} className={secondaryButton}>
            Discard draft
          </button>
        )}
        <button type="button" onClick={onCancel} className={textButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** How long typing must pause before the form asks the API for the Shares. */
const SPLIT_PAUSE_MS = 400;

/** What to ask the API to split, or null while the form can't be split yet: no valid total, no one
 * ticked, or a custom amount not yet an amount. */
function splitRequest(
  total: number | null,
  sharers: RosterTraveler[],
  customAmounts: Record<string, string> | null,
): SplitRequest | null {
  if (total === null || total <= 0 || sharers.length === 0) return null;
  if (!customAmounts) return { total, evenAmong: sharers.map((t) => t.id) };
  const shares = sharers.map((t) => ({ travelerId: t.id, amount: parseAmount(customAmounts[t.id] ?? "") }));
  if (shares.some((s) => s.amount === null)) return null;
  return { total, shares: shares as { travelerId: string; amount: number }[] };
}

/**
 * The Shares the API works out for this request, once typing has paused. Null while there's
 * nothing to show: no request, waiting for the pause or the answer, or the API refused it.
 * Old numbers are cleared as soon as anything changes, so they're never shown for a different total.
 */
function useOwed(request: SplitRequest | null, splitOf: (request: SplitRequest) => Promise<Share[]>): Share[] | null {
  const [owed, setOwed] = useState<Share[] | null>(null);
  // Compared as text: a request rebuilt with the same values shouldn't ask again.
  const requestText = request && JSON.stringify(request);
  useEffect(() => {
    setOwed(null);
    if (!requestText) return;
    let current = true;
    const timer = setTimeout(() => {
      splitOf(JSON.parse(requestText))
        .then((shares) => current && setOwed(shares))
        .catch(() => {}); // Saving shows the reason; this line just stays hidden.
    }, SPLIT_PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [requestText, splitOf]);
  return owed;
}

/** "You 83.34 · Max 83.33 · Theo 83.33": the Conductor filling in the form is "You". */
function owedLine(shares: Share[], travelers: RosterTraveler[]): string {
  const conductor = travelers.find((t) => t.isConductor)?.id;
  return shares.map((s) => `${s.travelerId === conductor ? "You" : s.name} ${formatAmount(s.amount)}`).join(" · ");
}

/** Why custom amounts can't be saved yet, or null if they add up (or aren't all typed in). */
function customMismatch(total: number | null, amounts: (number | null)[]): string | null {
  if (total === null || amounts.some((a) => a === null)) return null;
  const added = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  if (added === total) return null;
  return `These add up to ${formatAmount(added)}, but the total is ${formatAmount(total)}.`;
}

/**
 * Paste a Booking Confirmation (or, on the demo, also pick a sample) to fill in the form. Optional:
 * every field can still be typed by hand. Nothing is saved until Save.
 */
function FillFromConfirmation({
  read,
  samples,
  onRead,
}: {
  read: (request: ExtractRequest) => Promise<Draft>;
  samples?: readonly { name: string; label: string }[];
  onRead: (draft: Draft) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [flags, setFlags] = useState<string[]>([]);

  async function readIt(request: ExtractRequest) {
    setProblem(null);
    setFlags([]);
    setReading(true);
    try {
      const draft = await read(request);
      setFlags(draft.flags);
      onRead(draft);
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't read it right now. Try again in a minute, or fill in the form by hand.");
    } finally {
      setReading(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`mt-4 ${secondaryButton}`}>
        Fill from confirmation
      </button>
    );
  }
  return (
    <div className="mt-4 rounded-2xl bg-bg p-4">
      <label className={fieldLabel}>
        Paste the confirmation email
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_CONFIRMATION}
          rows={5}
          className={input}
        />
      </label>
      <button
        type="button"
        disabled={reading || !text.trim()}
        onClick={() => readIt({ text })}
        className={`mt-2 ${secondaryButton}`}
      >
        Read confirmation
      </button>
      {samples && (
        <>
          <p className={`mt-4 ${fieldLabel}`}>Or try a sample confirmation</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {samples.map((sample) => (
              <button
                key={sample.name}
                type="button"
                disabled={reading}
                onClick={() => readIt({ sample: sample.name })}
                className={smallButton}
              >
                {sample.label}
              </button>
            ))}
          </div>
        </>
      )}
      <p className={hint}>
        An AI model (Claude, on Amazon Bedrock) reads the email. It fills in only empty fields; check each value before
        saving. The email itself is never saved.
      </p>
      {reading && <Loading>Reading the confirmation…</Loading>}
      {flags.map((flag) => (
        <Problem key={flag}>{flag}</Problem>
      ))}
      {problem && <Problem>{problem}</Problem>}
    </div>
  );
}

/** The longest paste the API reads (MAX_TEXT in api/.../extraction.py). */
const MAX_CONFIRMATION = 20_000;

/** Under one field: what the Booking Confirmation said about it. Its flag (blank, or a currency
 * to check), "Confirmation says: …" when the field now holds something else, and the line the value
 * came from. Linked to the field (aria-describedby), so a screen reader reads it with the field. */
function FieldNotes<T extends string | number>({
  id,
  found,
  differs,
  shown = String,
  alsoFlag,
}: {
  id: string;
  found?: Found<T>;
  /** Whether what's in the field now differs from the confirmation's value. */
  differs: boolean;
  shown?: (value: T) => string;
  alsoFlag?: string | null;
}) {
  if (!found) return <span id={id} hidden />;
  const flags = [found.flag, alsoFlag].filter(Boolean);
  return (
    <div id={id} className="mt-1 space-y-0.5 text-xs">
      {flags.map((flag) => (
        <p key={flag} className="font-semibold text-accent-text">
          {flag}
        </p>
      ))}
      {found.value !== null && differs && <p className="font-semibold">Confirmation says: {shown(found.value)}</p>}
      {found.source && <p className="text-muted">From the confirmation: “{found.source}”</p>}
    </div>
  );
}
