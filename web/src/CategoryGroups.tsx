import { type ReactNode, useId, useState } from "react";
import { EmptyCat } from "./Cat";
import { CATEGORIES, formatAmount } from "./expenses";
import { label } from "./ui";

export type Category = (typeof CATEGORIES)[number];

/**
 * Expenses behind Category chips. With "All" they're grouped by Category, in the usual order,
 * each heading with its subtotal; a chip shows only its Category. Used by the Traveler's and the
 * Conductor's Expenses tabs, which differ only in what's added up and how an Expense is drawn.
 */
export function CategoryGroups<T extends { id: string; category: string }>({
  expenses,
  subtotal,
  totalName,
  nothingYet,
  renderExpense,
}: {
  expenses: T[];
  /** What a Category's heading shows, in cents. Given the Category's Expenses. */
  subtotal: (category: Category, expenses: T[]) => number;
  /** Names the shown subtotals added up: "Your Shares", "Total". */
  totalName: string;
  /** The empty list's message, with "All" on. */
  nothingYet: string;
  /** One Expense, as a list item. */
  renderExpense: (expense: T) => ReactNode;
}) {
  /** The Category chip that's on, or null for "All". */
  const [filter, setFilter] = useState<Category | null>(null);
  const id = useId();

  const groups = (filter ? [filter] : CATEGORIES)
    .map((category) => {
      const inCategory = expenses.filter((e) => e.category === category);
      return { category, expenses: inCategory, subtotal: subtotal(category, inCategory) };
    })
    .filter((group) => group.expenses.length > 0);
  const shown = groups.reduce((count, group) => count + group.expenses.length, 0);
  const total = groups.reduce((sum, group) => sum + group.subtotal, 0);

  return (
    <>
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

      {shown === 0 ? (
        <EmptyCat>{filter ? `Nothing in ${filter} yet.` : nothingYet}</EmptyCat>
      ) : (
        <>
          <p className="mt-4 flex justify-between text-sm">
            <span className="text-muted">
              {shown} {shown === 1 ? "Expense" : "Expenses"}
            </span>
            <span className="font-bold">
              {totalName} <span className="font-mono tabular-nums">{formatAmount(total)}</span>
            </span>
          </p>
          {groups.map((group) => (
            <section key={group.category} aria-labelledby={`${id}-${group.category}`}>
              <h3 id={`${id}-${group.category}`} className={`mt-5 flex justify-between ${label}`}>
                <span>{group.category}</span>
                <span className="font-mono tabular-nums">{formatAmount(group.subtotal)}</span>
              </h3>
              <ul aria-label={`${group.category} Expenses`} className="mt-2 space-y-2">
                {group.expenses.map(renderExpense)}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}
