import type { ReactNode } from "react";

/*
 * The building blocks every screen shares, as Tailwind classes in the theme colours (see index.css).
 * Kept in one place so a form on one tab looks like a form on any other.
 */

/** Small capitals over a figure or a card: "SHARES", "TRAVELERS". */
export const label = "text-[11px] font-bold uppercase tracking-[0.18em] text-muted";

/** A white card on the page background. */
export const card = "rounded-3xl bg-white p-5";

/** A form field's label, with the field inside it. */
export const fieldLabel = "block text-sm font-semibold";

/** A text box, date or select. The ring shows which field has focus. */
export const input =
  "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 font-normal text-brand focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";

/** The one main action on a screen or form: "Save Expense", "Add an Expense". */
export const primaryButton =
  "rounded-full bg-brand px-4 py-3 text-sm font-bold text-white disabled:opacity-60";

/** A lesser action next to a main one: "Edit Trip", "New Trip". */
export const secondaryButton = "rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold";

/** Edit, Delete, Rename and the like, on a row of a list. */
export const smallButton = "rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold";

/** Backing out of a form without saving. */
export const textButton = "px-3 py-2 text-sm font-semibold text-muted underline";

/** A short hint under a field. */
export const hint = "mt-1 text-xs text-muted";

/** Something's loading: announced to screen readers as a status. */
export function Loading({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="mt-6 text-center text-sm text-muted">
      {children}
    </p>
  );
}

/** Something went wrong, or a change was refused: announced to screen readers straight away. */
export function Problem({ children, className = "mt-3" }: { children: ReactNode; className?: string }) {
  return (
    <p role="alert" className={`${className} rounded-xl border-l-4 border-accent-text bg-white px-3 py-2 text-sm font-semibold text-accent-text`}>
      {children}
    </p>
  );
}
