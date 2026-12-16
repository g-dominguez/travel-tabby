import { type ReactNode, useId, useState } from "react";
import { EmptyCat } from "./Cat";
import { formatAmount } from "./expenses";
import { label } from "./ui";

/**
 * A list behind chips: "All", then one chip per key (a Category, a Traveler). With "All" the items
 * are grouped by key, in the keys' order, each heading with its subtotal, and empty groups left
 * out. A chip shows only its key's items: under its own heading, or, given summary, under that.
 *
 * The chip that's on is kept here, unless selected and onSelect are given to keep it outside (so
 * another screen can choose it).
 */
export function ChipGroups<T extends { id: string }, K extends string>({
  chipsName,
  keys,
  keyOf,
  nameOf = (key) => key,
  items,
  noun,
  subtotal,
  totalName,
  nothingYet,
  nothingIn,
  summary,
  renderItem,
  selected,
  onSelect,
}: {
  /** The chips' accessible name: "Category", "Traveler". */
  chipsName: string;
  /** One chip and group each, in this order. */
  keys: K[];
  keyOf: (item: T) => K;
  /** What a chip and its heading say. The key itself, unless given. */
  nameOf?: (key: K) => string;
  items: T[];
  /** What one item and several are called: ["Expense", "Expenses"]. */
  noun: [string, string];
  /** What a group's heading shows, in cents. Given the key's items. */
  subtotal: (key: K, items: T[]) => number;
  /** Names the shown subtotals added up: "Your Shares", "Total". */
  totalName: string;
  /** The empty list's message, with "All" on. */
  nothingYet: string;
  /** The message when a chip's key has no items. */
  nothingIn: (key: K) => string;
  /** Shown first when a chip is on, in place of the count, total and heading. */
  summary?: (key: K, items: T[]) => ReactNode;
  /** One item, as a list item. */
  renderItem: (item: T) => ReactNode;
  /** The chip that's on (null for "All"), when kept outside. */
  selected?: K | null;
  onSelect?: (key: K | null) => void;
}) {
  const [own, setOwn] = useState<K | null>(null);
  const chosen = onSelect ? (selected ?? null) : own;
  // A chip that's gone (its key no longer listed) leaves "All" on.
  const filter = chosen !== null && keys.includes(chosen) ? chosen : null;
  const select = onSelect ?? setOwn;
  const id = useId();

  const groups = (filter ? [filter] : keys)
    .map((key) => {
      const inGroup = items.filter((item) => keyOf(item) === key);
      return { key, items: inGroup, subtotal: subtotal(key, inGroup) };
    })
    .filter((group) => group.items.length > 0);
  const shown = groups.reduce((count, group) => count + group.items.length, 0);
  const total = groups.reduce((sum, group) => sum + group.subtotal, 0);

  const list = (group: (typeof groups)[number]) => (
    <ul aria-label={`${nameOf(group.key)} ${noun[1]}`} className="mt-2 space-y-2">
      {group.items.map(renderItem)}
    </ul>
  );

  let body: ReactNode;
  if (filter && summary) {
    body = (
      <>
        {summary(filter, groups[0]?.items ?? [])}
        {groups[0] ? list(groups[0]) : <EmptyCat>{nothingIn(filter)}</EmptyCat>}
      </>
    );
  } else if (shown === 0) {
    body = <EmptyCat>{filter ? nothingIn(filter) : nothingYet}</EmptyCat>;
  } else {
    body = (
      <>
        <p className="mt-4 flex justify-between text-sm">
          <span className="text-muted">
            {shown} {shown === 1 ? noun[0] : noun[1]}
          </span>
          <span className="font-bold">
            {totalName} <span className="font-mono tabular-nums">{formatAmount(total)}</span>
          </span>
        </p>
        {groups.map((group) => (
          <section key={group.key} aria-labelledby={`${id}-${group.key}`}>
            <h3 id={`${id}-${group.key}`} className={`mt-5 flex justify-between ${label}`}>
              <span>{nameOf(group.key)}</span>
              <span className="font-mono tabular-nums">{formatAmount(group.subtotal)}</span>
            </h3>
            {list(group)}
          </section>
        ))}
      </>
    );
  }

  return (
    <>
      <div role="group" aria-label={chipsName} className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
        {[null, ...keys].map((key) => (
          <button
            key={key ?? "All"}
            type="button"
            aria-pressed={filter === key}
            onClick={() => select(key)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${
              filter === key ? "bg-brand text-white" : "bg-white text-brand"
            }`}
          >
            {key === null ? "All" : nameOf(key)}
          </button>
        ))}
      </div>
      {body}
    </>
  );
}
