import type { ReactNode } from "react";
import { ChipGroups } from "./ChipGroups";
import { CATEGORIES } from "./expenses";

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
  return (
    <ChipGroups
      chipsName="Category"
      keys={[...CATEGORIES]}
      keyOf={(expense) => expense.category as Category}
      items={expenses}
      noun={["Expense", "Expenses"]}
      subtotal={subtotal}
      totalName={totalName}
      nothingYet={nothingYet}
      nothingIn={(category) => `Nothing in ${category} yet.`}
      renderItem={renderExpense}
    />
  );
}
