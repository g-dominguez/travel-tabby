import type { ReactNode } from "react";
import { label } from "./ui";

/**
 * A ticket card: one amount large on top, a perforated line, then a stub of StubItems with the
 * figures behind it. The Traveler's Balance and the Conductor's Trip totals are both drawn as one.
 * It's a list, named by `name`, so each figure is read out with its label.
 */
export function Ticket({
  name,
  headline,
  amount,
  currency,
  columns,
  children,
}: {
  name: string;
  /** The label over the large amount: "You owe", "Outstanding". */
  headline: string;
  amount: string;
  currency: string;
  /** How many StubItems sit side by side. */
  columns: 2 | 3;
  /** The stub: StubItems, or other list items. */
  children: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-3xl bg-white shadow-lg">
      <ul aria-label={name} className={`grid ${columns === 2 ? "grid-cols-2" : "grid-cols-3"} gap-y-5 pb-5 text-center`}>
        <li className={`relative ${columns === 2 ? "col-span-2" : "col-span-3"} p-5 pb-6 text-left`}>
          <span className={`block ${label}`}>{headline}</span>
          <span className="mt-2 block font-mono text-5xl font-bold tracking-tight tabular-nums">{amount}</span>
          {/* The perforation: a dashed line with a notch cut from each side. */}
          <span aria-hidden="true" className="absolute inset-x-4 bottom-0 border-t-2 border-dashed border-line" />
          <span aria-hidden="true" className="absolute -bottom-3 -left-3 h-6 w-6 rounded-full bg-bg" />
          <span aria-hidden="true" className="absolute -bottom-3 -right-3 h-6 w-6 rounded-full bg-bg" />
        </li>
        {children}
      </ul>
      <p className={`absolute right-5 top-5 ${label}`}>
        <span className="sr-only">Amounts in </span>
        {currency}
      </p>
    </div>
  );
}

/** One figure on a ticket's stub: its name in small capitals over the amount. */
export function StubItem({ name, value }: { name: string; value: string }) {
  return (
    <li>
      <span className={`block ${label}`}>{name}</span>
      <span className="mt-1 block font-mono text-sm font-bold tabular-nums">{value}</span>
    </li>
  );
}
