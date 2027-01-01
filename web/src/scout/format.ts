// Formatting shared by the award and cash Proposals (ported from Scout's web/src/format.ts).
import type { Money } from "./api";

/** Whole units: {"amount": "2700", "currency": "USD"} -> "$2,700". */
export function money(m: Money): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: m.currency, maximumFractionDigits: 0 }).format(
    Number(m.amount),
  );
}

/** "2027-07-17" -> "Sat, Jul 17". */
export function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** "2027-04-28" -> "Apr 28". */
export function shortDate(day: string): string {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
