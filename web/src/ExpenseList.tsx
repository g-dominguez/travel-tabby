import { type FormEvent, useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { CategoryGroups } from "./CategoryGroups";
import {
  CATEGORIES,
  type Expense,
  type ExpenseRequest,
  formatAmount,
  parseAmount,
  type Share,
  type SplitRequest,
} from "./expenses";
import { formatDate, formatMoment, type RosterTraveler, type Trip } from "./trips";
import {
  card,
  fieldLabel,
  hint,
  input,
  label,
  Loading,
  primaryButton,
  Problem,
  smallButton,
  textButton,
} from "./ui";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /** editing: "new" while adding an Expense, or the ID of the one being edited. */
  | { kind: "ok"; expenses: Expense[]; editing: string | null };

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

  useEffect(() => {
    apiGet<{ expenses: Expense[] }>(auth, path)
      .then(({ expenses }) => setState({ kind: "ok", expenses, editing: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  if (state.kind === "loading") return <Loading>Loading Expenses…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load the Expenses.</Problem>;

  const { expenses, editing } = state;
  const show = (next: Expense[]) => {
    setState({ kind: "ok", expenses: newestFirst(next), editing: null });
    onChanged();
  };
  const editingExpense = expenses.find((e) => e.id === editing);

  async function save(request: ExpenseRequest) {
    if (editingExpense) {
      const saved = await apiSend<Expense>(auth, "PUT", `${path}/${editingExpense.id}`, request);
      show(expenses.map((e) => (e.id === saved.id ? saved : e)));
    } else {
      show([await apiSend<Expense>(auth, "POST", path, request), ...expenses]);
    }
  }

  async function splitOf(request: SplitRequest): Promise<Share[]> {
    const body = editingExpense ? { ...request, expenseId: editingExpense.id } : request;
    return (await apiSend<{ shares: Share[] }>(auth, "POST", `${path}/split`, body)).shares;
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
      {editing ? (
        <ExpenseForm
          key={editing}
          travelers={travelers}
          initial={editingExpense}
          splitOf={splitOf}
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

/** The order the API lists them in: newest charge first, then most recently updated. */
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
  splitOf,
  onSubmit,
  onCancel,
}: {
  travelers: RosterTraveler[];
  initial?: Expense;
  /** Asks the API what each Traveler would owe, saving nothing. */
  splitOf: (request: SplitRequest) => Promise<Share[]>;
  onSubmit: (request: ExpenseRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const saved = new Map(initial?.shares.map((s) => [s.travelerId, s.amount]));
  // New Shares only go to active Travelers; a deactivated one keeps a Share they already had.
  const choosable = travelers.filter((t) => t.active || saved.has(t.id));
  const [included, setIncluded] = useState(() => new Set(initial ? saved.keys() : choosable.map((t) => t.id)));
  const [custom, setCustom] = useState(Boolean(initial));
  const [total, setTotal] = useState(initial ? formatAmount(initial.total) : "");
  /** What's typed in each Traveler's custom amount box, by Traveler ID. */
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries([...saved].map(([id, amount]) => [id, formatAmount(amount)])),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
        ...split,
      });
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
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
      <h3 className="text-lg font-bold">{initial ? "Edit Expense" : "New Expense"}</h3>
      <label className={`mt-4 ${fieldLabel}`}>
        Description
        <input name="description" defaultValue={initial?.description} maxLength={200} className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Date charged
        <input name="dateCharged" type="date" defaultValue={initial?.dateCharged} className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Total
        <input
          value={total}
          onChange={(event) => setTotal(event.target.value)}
          inputMode="decimal"
          autoComplete="off"
          className={input}
        />
      </label>
      {owed && <p className={hint}>{owedLine(owed, travelers)}</p>}
      <label className={`mt-4 ${fieldLabel}`}>
        Category
        <select name="category" defaultValue={initial?.category} className={input}>
          {CATEGORIES.map((category) => (
            <option key={category}>{category}</option>
          ))}
        </select>
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Booking link or reference
        <input
          name="bookingRef"
          defaultValue={initial?.bookingRef}
          maxLength={1000}
          autoComplete="off"
          className={input}
        />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Private note (only you see this)
        <textarea name="privateNote" defaultValue={initial?.privateNote} maxLength={2000} rows={2} className={input} />
      </label>

      {/* The divider is on a wrapper: a legend sits on its fieldset's border instead of below it. */}
      <div className="mt-5 border-t border-line pt-4">
        <fieldset>
          <legend className={label}>Who it's for</legend>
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
        </fieldset>
      </div>

      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex items-center gap-2">
        <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
          Save Expense
        </button>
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
