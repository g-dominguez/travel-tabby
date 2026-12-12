import { useEffect, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { CategoryGroups } from "./CategoryGroups";
import { BookingRef } from "./ExpenseList";
import { formatAmount, type MyExpenses as MyExpensesData, type TravelerExpense } from "./expenses";
import { Loading, Problem } from "./ui";
import { formatDate, formatMoment, type Trip } from "./trips";

/**
 * A Traveler's Expenses tab: only the Expenses they have a Share in, each with its total and their
 * Share. Category chips filter the list; with "All" it's grouped by Category, each heading with the
 * Traveler's Shares in it added up. Read-only.
 */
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

  if (state.kind === "loading") return <Loading>Loading Expenses…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load your Expenses.</Problem>;

  // The subtotals come from the API, which adds up each Category's Shares.
  const { byCategory } = state;
  return (
    <>
      <h2 className="sr-only">Your Expenses</h2>
      <CategoryGroups
        expenses={state.expenses}
        subtotal={(category) => byCategory.find((c) => c.category === category)?.amount ?? 0}
        totalName="Your Shares"
        nothingYet="Nothing for you yet."
        renderExpense={(expense) => <ExpenseCard key={expense.id} expense={expense} />}
      />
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
