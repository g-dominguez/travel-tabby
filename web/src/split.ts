import { useEffect, useState } from "react";
import { formatAmount, parseAmount, type Share, type SplitRequest } from "./expenses";

/*
 * Splitting an Expense in a form, shared by the Conductor's and a Traveler's Add Expense. The API
 * works out the Shares (splitExpense): these only build the request and show its answer.
 */

/** How long typing must pause before the form asks the API for the Shares. */
export const SPLIT_PAUSE_MS = 400;

/** What to ask the API to split, or null while the form can't be split yet: no valid total, no one
 * ticked, or a custom amount not yet an amount. */
export function splitRequest(
  total: number | null,
  sharers: { id: string }[],
  customAmounts: Record<string, string> | null,
): SplitRequest | null {
  if (total === null || total <= 0 || sharers.length === 0) return null;
  if (!customAmounts) return { total, evenAmong: sharers.map((t) => t.id) };
  const shares = sharers.map((t) => ({ travelerId: t.id, amount: parseAmount(customAmounts[t.id] ?? "") }));
  if (shares.some((s) => s.amount === null)) return null;
  return { total, shares: shares as { travelerId: string; amount: number }[] };
}

/**
 * The Shares the API works out for this request, once typing has paused. Null while there's
 * nothing to show: no request, waiting for the pause or the answer, or the API refused it.
 * Old numbers are cleared as soon as anything changes, so they're never shown for a different total.
 */
export function useOwed(request: SplitRequest | null, splitOf: (request: SplitRequest) => Promise<Share[]>): Share[] | null {
  const [owed, setOwed] = useState<Share[] | null>(null);
  // Compared as text: a request rebuilt with the same values shouldn't ask again.
  const requestText = request && JSON.stringify(request);
  useEffect(() => {
    setOwed(null);
    if (!requestText) return;
    let current = true;
    const timer = setTimeout(() => {
      splitOf(JSON.parse(requestText))
        .then((shares) => current && setOwed(shares))
        .catch(() => {}); // Saving shows the reason; this line just stays hidden.
    }, SPLIT_PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [requestText, splitOf]);
  return owed;
}

/** Why custom amounts can't be saved yet, or null if they add up (or aren't all typed in). */
export function customMismatch(total: number | null, amounts: (number | null)[]): string | null {
  if (total === null || amounts.some((a) => a === null)) return null;
  const added = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  if (added === total) return null;
  return `These add up to ${formatAmount(added)}, but the total is ${formatAmount(total)}.`;
}
