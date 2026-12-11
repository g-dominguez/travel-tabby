import { useEffect, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { EmptyCat } from "./Cat";
import { BookingRef } from "./ExpenseList";
import { CATEGORIES, formatAmount, type MyExpenses as MyExpensesData, type TravelerExpense } from "./expenses";
import { label } from "./Shell";
import { formatDate, formatMoment, type Trip } from "./trips";

type Category = (typeof CATEGORIES)[number];

/**
 * A Traveler's Expenses tab: only the Expenses they have a Share in, each with its total and their
 * Share. Category chips filter the list; with "All" it's grouped by Category, each heading with the
 * Traveler's Shares in it added up. Read-only.
 */
export function MyExpenses({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | ({ kind: "ok" } & MyExpensesData)>({
    kind: "loading",
  });
  /** The Category chip that's on, or null for "All". */
  const [filter, setFilter] = useState<Category | null>(null);
  const path = `/api/trips/${trip.id}/expenses`;

  useEffect(() => {
    apiGet<MyExpensesData>(auth, path)
      .then((data) => setState({ kind: "ok", ...data }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  if (state.kind === "loading") return <p role="status">Loading Expenses…</p>;
  if (state.kind === "error") return <p role="alert">Couldn't load your Expenses.</p>;

  // The subtotals come from the API, which adds up each Category's Shares.
  const subtotal = (category: string) => state.byCategory.find((c) => c.category === category)?.amount ?? 0;
  const groups = (filter ? [filter] : CATEGORIES)
    .map((category) => ({ category, expenses: state.expenses.filter((e) => e.category === category) }))
    .filter((group) => group.expenses.length > 0);
  const shown = groups.flatMap((group) => group.expenses);
  const total = filter ? subtotal(filter) : state.byCategory.reduce((sum, c) => sum + c.amount, 0);

  return (
    <>
      <h2 className="sr-only">Your Expenses</h2>
      <div role="group" aria-label="Category" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
        {[null, ...CATEGORIES].map((category) => (
          <button
            key={category ?? "All"}
            type="button"
            aria-pressed={filter === category}
            onClick={() => setFilter(category)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${
              filter === category ? "bg-brand text-white" : "bg-white text-brand"
            }`}
          >
            {category ?? "All"}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyCat>{filter ? `Nothing in ${filter} yet.` : "Nothing for you yet."}</EmptyCat>
      ) : (
        <>
          <p className="mt-4 flex justify-between text-sm">
            <span className="text-muted">
              {shown.length} {shown.length === 1 ? "Expense" : "Expenses"}
            </span>
            <span className="font-bold">
              Your Shares <span className="font-mono tabular-nums">{formatAmount(total)}</span>
            </span>
          </p>
          {groups.map(({ category, expenses }) => (
            <section key={category} aria-labelledby={`category-${category}`}>
              <h3 id={`category-${category}`} className={`mt-5 flex justify-between ${label}`}>
                <span>{category}</span>
                <span className="font-mono tabular-nums">{formatAmount(subtotal(category))}</span>
              </h3>
              <ul aria-label={`${category} Expenses`} className="mt-2 space-y-2">
                {expenses.map((expense) => (
                  <ExpenseCard key={expense.id} expense={expense} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}

function ExpenseCard({ expense }: { expense: TravelerExpense }) {
  return (
    <li aria-label={expense.description} className="rounded-2xl bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{expense.description}</p>
          <p className="text-xs text-muted">Charged {formatDate(expense.dateCharged)}</p>
        </div>
        <div className="shrink-0 text-right">
          <p>
            <span className="text-xs text-muted">Your Share </span>
            <span className="font-mono font-bold tabular-nums">{formatAmount(expense.myShare)}</span>
          </p>
          <p className="text-xs text-muted">
            Total <span className="font-mono tabular-nums">{formatAmount(expense.total)}</span>
          </p>
        </div>
      </div>
      {expense.bookingRef && <BookingRef value={expense.bookingRef} />}
      <p className="mt-1 text-xs text-muted">Updated {formatMoment(expense.lastUpdated)}</p>
    </li>
  );
}
