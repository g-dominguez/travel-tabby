import { type FormEvent, useEffect, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import {
  CATEGORIES,
  type Expense,
  type ExpenseRequest,
  formatAmount,
  type MyExpenses as MyExpensesData,
  parseAmount,
} from "./expenses";
import { formatDate, formatMoment, type RosterTraveler, type Trip } from "./trips";

const input = "mt-1 w-full rounded border border-gray-300 px-3 py-2";
const smallButton = "rounded border border-gray-300 px-2 py-1 text-xs";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /** editing: "new" while adding an Expense, or the ID of the one being edited. */
  | { kind: "ok"; expenses: Expense[]; editing: string | null };

/** The Conductor's Expenses: every one, with all of its Shares and its private note. */
export function Expenses({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [problem, setProblem] = useState<string | null>(null);
  const path = `/api/trips/${trip.id}/expenses`;
  const travelers = trip.travelers ?? [];

  useEffect(() => {
    apiGet<{ expenses: Expense[] }>(auth, path)
      .then(({ expenses }) => setState({ kind: "ok", expenses, editing: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  if (state.kind === "loading") return <p role="status" className="mt-6">Loading Expenses…</p>;
  if (state.kind === "error") return <p role="alert" className="mt-6">Couldn't load the Expenses.</p>;

  const { expenses, editing } = state;
  const show = (next: Expense[]) => setState({ kind: "ok", expenses: newestFirst(next), editing: null });
  const editingExpense = expenses.find((e) => e.id === editing);

  async function save(request: ExpenseRequest) {
    if (editingExpense) {
      const saved = await apiSend<Expense>(auth, "PUT", `${path}/${editingExpense.id}`, request);
      show(expenses.map((e) => (e.id === saved.id ? saved : e)));
    } else {
      show([await apiSend<Expense>(auth, "POST", path, request), ...expenses]);
    }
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
    <>
      <h3 className="mt-6 text-sm font-medium">Expenses</h3>
      {editing ? (
        <ExpenseForm
          key={editing}
          travelers={travelers}
          initial={editingExpense}
          onSubmit={save}
          onCancel={() => setState({ ...state, editing: null })}
        />
      ) : (
        <button
          type="button"
          onClick={() => setState({ ...state, editing: "new" })}
          className="mt-2 rounded bg-teal-700 px-3 py-2 text-sm font-medium text-white"
        >
          Add an Expense
        </button>
      )}
      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      {expenses.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">No Expenses yet.</p>
      ) : (
        <ul aria-label="Expenses" className="mt-2 divide-y divide-gray-200">
          {expenses.map((expense) => (
            <ExpenseRow
              key={expense.id}
              expense={expense}
              travelers={travelers}
              onEdit={() => setState({ ...state, editing: expense.id })}
              onDelete={() => remove(expense)}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** A Traveler's own Expenses: only those they have a Share in, each with its total and their Share. Read-only. */
export function MyExpenses({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | ({ kind: "ok" } & MyExpensesData)>({
    kind: "loading",
  });
  const path = `/api/trips/${trip.id}/expenses`;

  useEffect(() => {
    apiGet<MyExpensesData>(auth, path)
      .then((data) => setState({ kind: "ok", ...data }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  if (state.kind === "loading") return <p role="status" className="mt-6">Loading Expenses…</p>;
  if (state.kind === "error") return <p role="alert" className="mt-6">Couldn't load your Expenses.</p>;

  return (
    <>
      <h3 className="mt-6 text-sm font-medium">Your Expenses</h3>
      {state.byCategory.length > 0 && (
        <ul aria-label="Your Shares by Category" className="mt-2 rounded border border-gray-200 p-3 text-sm">
          {state.byCategory.map(({ category, amount }) => (
            <li key={category} className="flex justify-between">
              <span>{category}</span>
              <span>{formatAmount(amount)}</span>
            </li>
          ))}
          <li className="mt-1 flex justify-between border-t border-gray-200 pt-1 font-medium">
            <span>Total</span>
            <span>{formatAmount(state.byCategory.reduce((sum, c) => sum + c.amount, 0))}</span>
          </li>
        </ul>
      )}
      {state.expenses.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">Nothing for you yet.</p>
      ) : (
        <ul aria-label="Expenses" className="mt-2 divide-y divide-gray-200">
          {state.expenses.map((expense) => (
            <li key={expense.id} aria-label={expense.description} className="py-3">
              <div className="flex justify-between gap-2">
                <span className="font-medium">{expense.description}</span>
                <span>Your Share {formatAmount(expense.myShare)}</span>
              </div>
              <p className="text-xs text-gray-600">
                {expense.category} · charged {formatDate(expense.dateCharged)} · Total {formatAmount(expense.total)}
              </p>
              {expense.bookingRef && <BookingRef value={expense.bookingRef} />}
              <p className="mt-1 text-xs text-gray-500">Updated {formatMoment(expense.lastUpdated)}</p>
            </li>
          ))}
        </ul>
      )}
    </>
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
    <li aria-label={expense.description} className="py-3">
      <div className="flex justify-between gap-2">
        <span className="font-medium">{expense.description}</span>
        <span>{formatAmount(expense.total)}</span>
      </div>
      <p className="text-xs text-gray-600">
        {expense.category} · charged {formatDate(expense.dateCharged)}
      </p>
      <ul aria-label={`Shares of ${expense.description}`} className="mt-1 text-sm">
        {expense.shares.map((share) => (
          <li key={share.travelerId} className="flex justify-between">
            <span>
              {share.name}
              {deactivated.has(share.travelerId) && " (deactivated)"}
            </span>
            <span>{formatAmount(share.amount)}</span>
          </li>
        ))}
      </ul>
      {expense.bookingRef && <BookingRef value={expense.bookingRef} />}
      {expense.privateNote && (
        <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700">Private note: {expense.privateNote}</p>
      )}
      <div className="mt-1 flex items-center gap-2">
        <p className="flex-1 text-xs text-gray-500">Updated {formatMoment(expense.lastUpdated)}</p>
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
function BookingRef({ value }: { value: string }) {
  const isWebAddress = /^https?:\/\//i.test(value);
  return (
    <p className="mt-1 break-all text-sm">
      {isWebAddress ? (
        <a href={value} target="_blank" rel="noopener noreferrer" className="text-teal-700 underline">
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
  onSubmit,
  onCancel,
}: {
  travelers: RosterTraveler[];
  initial?: Expense;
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
    <form onSubmit={submit} className="mt-2 rounded border border-gray-200 p-3">
      <label className="block text-sm">
        Description
        <input name="description" defaultValue={initial?.description} maxLength={200} className={input} />
      </label>
      <label className="mt-2 block text-sm">
        Date charged
        <input name="dateCharged" type="date" defaultValue={initial?.dateCharged} className={input} />
      </label>
      <label className="mt-2 block text-sm">
        Total
        <input
          value={total}
          onChange={(event) => setTotal(event.target.value)}
          inputMode="decimal"
          autoComplete="off"
          className={input}
        />
      </label>
      <label className="mt-2 block text-sm">
        Category
        <select name="category" defaultValue={initial?.category} className={input}>
          {CATEGORIES.map((category) => (
            <option key={category}>{category}</option>
          ))}
        </select>
      </label>
      <label className="mt-2 block text-sm">
        Booking link or reference
        <input
          name="bookingRef"
          defaultValue={initial?.bookingRef}
          maxLength={1000}
          autoComplete="off"
          className={input}
        />
      </label>
      <label className="mt-2 block text-sm">
        Private note (only you see this)
        <textarea name="privateNote" defaultValue={initial?.privateNote} maxLength={2000} rows={2} className={input} />
      </label>

      <fieldset className="mt-3">
        <legend className="text-sm font-medium">Who it's for</legend>
        {choosable.map((traveler) => (
          <div key={traveler.id} className="mt-1 flex items-center gap-2 text-sm">
            <label className="flex flex-1 items-center gap-2">
              <input type="checkbox" checked={included.has(traveler.id)} onChange={() => toggle(traveler.id)} />
              {traveler.active ? traveler.name : `${traveler.name} (deactivated)`}
            </label>
            {custom && included.has(traveler.id) && (
              <input
                aria-label={`Amount for ${traveler.name}`}
                value={amounts[traveler.id] ?? ""}
                onChange={(event) => setAmounts({ ...amounts, [traveler.id]: event.target.value })}
                inputMode="decimal"
                autoComplete="off"
                className="w-28 rounded border border-gray-300 px-2 py-1"
              />
            )}
          </div>
        ))}
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={custom} onChange={() => setCustom(!custom)} />
          Custom amounts
        </label>
        <p className="mt-1 text-xs text-gray-600">
          {custom
            ? "Set what each ticked Traveler owes. Together they must add up to the total."
            : "Split evenly among everyone ticked. Leftover cents go to the Conductor's Share."}
        </p>
        {mismatch && (
          <p role="alert" className="mt-1 text-sm text-red-700">
            {mismatch}
          </p>
        )}
      </fieldset>

      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="flex-1 rounded bg-teal-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          Save Expense
        </button>
        <button type="button" onClick={onCancel} className="px-3 py-2 text-sm underline">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Why custom amounts can't be saved yet, or null if they add up (or aren't all typed in). */
function customMismatch(total: number | null, amounts: (number | null)[]): string | null {
  if (total === null || amounts.some((a) => a === null)) return null;
  const added = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  if (added === total) return null;
  return `These add up to ${formatAmount(added)}, but the total is ${formatAmount(total)}.`;
}
