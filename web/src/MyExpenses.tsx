import { useEffect, useState } from "react";
import { CategoryGroups } from "./CategoryGroups";
import { BookingRef } from "./ExpenseList";
import { formatAmount, type MyExpenses as MyExpensesData, type TravelerExpense } from "./expenses";
import { hint, Loading, Problem } from "./ui";
import { formatDate, formatMoment } from "./trips";
import { SignedOut, type TripCalls } from "./tripApi";

/**
 * The Expenses view of a Traveler's Expenses tab: the Expenses they paid or have a Share in (ADR 0012),
 * each with who paid it, its total and their Share. On one they paid they also see every Share and
 * their private note. Category chips filter the list; with "All" it's grouped by Category, each
 * heading with the Traveler's Shares in it added up.
 */
export function MyExpenses({ api, you, onSignedOut }: { api: TripCalls; you: string; onSignedOut: () => void }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | ({ kind: "ok" } & MyExpensesData)>({
    kind: "loading",
  });
  useEffect(() => {
    api
      .myExpenses()
      .then((data) => setState({ kind: "ok", ...data }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [api, onSignedOut]);

  if (state.kind === "loading") return <Loading>Loading Expenses…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load your Expenses.</Problem>;

  // The subtotals come from the API, which adds up each Category's Shares.
  const { byCategory } = state;
  return (
    <>
      <h2 className="sr-only">Your Expenses</h2>
      {state.someHiddenInPreview && (
        <p className={`mt-4 ${hint}`}>Some of their Expenses aren't shown: a preview shows only the ones you paid or are in.</p>
      )}
      <CategoryGroups
        expenses={state.expenses}
        subtotal={(category) => byCategory.find((c) => c.category === category)?.amount ?? 0}
        totalName="Your Shares"
        nothingYet="Nothing for you yet."
        renderExpense={(expense) => <ExpenseCard key={expense.id} expense={expense} paidByYou={expense.paidBy.travelerId === you} />}
      />
    </>
  );
}

function ExpenseCard({ expense, paidByYou }: { expense: TravelerExpense; paidByYou: boolean }) {
  return (
    <li aria-label={expense.description} className="rounded-2xl bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{expense.description}</p>
          <p className="text-xs text-muted">Charged {formatDate(expense.dateCharged)}</p>
          <p className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${paidByYou ? "bg-brand text-white" : "bg-bg"}`}>
            {paidByYou ? "You paid" : `Paid by ${expense.paidBy.name}`}
          </p>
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
      {paidByYou && (
        <ul aria-label="Shares" className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted">
          {expense.shares.map((share) => (
            <li key={share.travelerId}>
              {share.name} <span className="font-mono tabular-nums">{formatAmount(share.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {paidByYou && expense.privateNote && (
        <p className="mt-1 whitespace-pre-wrap text-xs">
          <span className="sr-only">Private note: </span>
          <span>{expense.privateNote}</span>
        </p>
      )}
      {expense.bookingRef && <BookingRef value={expense.bookingRef} />}
      <p className="mt-1 text-xs text-muted">Updated {formatMoment(expense.lastUpdated)}</p>
    </li>
  );
}
