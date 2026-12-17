import { useEffect, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { formatAmount } from "./expenses";
import type { RepaymentStatus } from "./repayments";
import { StubItem, Ticket } from "./Ticket";
import { SIGN_IN_LABELS, type SignIn, type Trip } from "./trips";
import { Loading, Problem } from "./ui";

/** What the Conductor gets from GET .../dashboard (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy).
 * Worked out by the API on every read, never stored. Amounts are whole cents. */
export type DashboardData = {
  totals: {
    totalCharged: number;
    /** The Conductor's own trip cost. */
    conductorShares: number;
    owedByOthers: number;
    received: number;
    /** What Travelers still owe. One Traveler's Credit doesn't reduce it. */
    outstanding: number;
  };
  /** Every Traveler but the Conductor, deactivated ones included. */
  travelers: {
    travelerId: string;
    name: string;
    active: boolean;
    signIn: SignIn;
    shares: number;
    repaid: number;
    /** Shares minus Repayments. Negative is a Credit. */
    balance: number;
    status: RepaymentStatus | null;
  }[];
};

/**
 * The Conductor's Dashboard, at the top of their Expenses tab: the Trip's totals as a ticket, with
 * what's still owed on top, then a row per Traveler. Read-only: tapping a row opens that Traveler's
 * Repayments. Loaded afresh each time it's mounted: TripView remounts it after an Expense or a
 * Repayment changes.
 */
export function Dashboard({
  auth,
  trip,
  onSignedOut,
  onOpenTraveler,
}: {
  auth: Auth;
  trip: Trip;
  onSignedOut: () => void;
  /** A Traveler's row was tapped: show their Repayments. */
  onOpenTraveler: (travelerId: string) => void;
}) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; data: DashboardData }>({
    kind: "loading",
  });
  const path = `/api/trips/${trip.id}/dashboard`;

  useEffect(() => {
    apiGet<DashboardData>(auth, path)
      .then((data) => setState({ kind: "ok", data }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  return (
    <section aria-labelledby="dashboard">
      <h2 id="dashboard" className="sr-only">
        Dashboard
      </h2>
      {state.kind === "loading" && <Loading>Loading the dashboard…</Loading>}
      {state.kind === "error" && <Problem className="mt-0">Couldn't load the dashboard.</Problem>}
      {state.kind === "ok" && (
        <>
          <TotalsTicket totals={state.data.totals} currency={trip.currency} />
          <TravelerBalances travelers={state.data.travelers} onOpen={onOpenTraveler} />
        </>
      )}
    </section>
  );
}

function TotalsTicket({ totals, currency }: { totals: DashboardData["totals"]; currency: string }) {
  return (
    <Ticket
      name="Trip totals"
      headline="Outstanding"
      amount={formatAmount(totals.outstanding)}
      currency={currency}
      columns={2}
    >
      <StubItem name="Total charged" value={formatAmount(totals.totalCharged)} />
      <StubItem name="Your Shares" value={formatAmount(totals.conductorShares)} />
      <StubItem name="Owed by others" value={formatAmount(totals.owedByOthers)} />
      <StubItem name="Received" value={formatAmount(totals.received)} />
    </Ticket>
  );
}

/** A Balance. A Credit is shown as a positive amount the Conductor owes back, never as a negative debt. */
export function BalanceAmount({ balance }: { balance: number }) {
  if (balance >= 0) return <>{formatAmount(balance)}</>;
  return (
    <>
      {formatAmount(-balance)}
      <span className="block font-sans font-normal text-muted"> Credit</span>
    </>
  );
}

/** A Repayment Status as a small pill, or a dash before there is one. */
export function StatusBadge({ status }: { status: RepaymentStatus | null }) {
  if (!status) return <>—</>;
  return (
    <span
      className={`inline-block rounded-full px-1 py-0.5 text-[10px] font-bold leading-tight ${
        NEEDS_PAYING.includes(status) ? "bg-accent-text text-white" : "bg-bg text-brand"
      }`}
    >
      {status}
    </span>
  );
}

/** Repayment Statuses that still need something from the Traveler stand out in pink. */
const NEEDS_PAYING: (RepaymentStatus | null)[] = ["Unpaid", "Partially paid"];

/** A row per Traveler: a table, so the amounts line up in columns. */
function TravelerBalances({
  travelers,
  onOpen,
}: {
  travelers: DashboardData["travelers"];
  onOpen: (travelerId: string) => void;
}) {
  const figure = "py-3 pl-1 text-right font-mono text-[11px] tabular-nums";
  return (
    <div className="mt-4 rounded-3xl bg-white px-2.5 pb-4 pt-3">
      {travelers.length === 0 ? (
        <p className="p-2 text-sm text-muted">No one else is on this Trip yet.</p>
      ) : (
        // Scrolls sideways rather than spill out of the card on the narrowest phones.
        <div className="overflow-x-auto">
          <table aria-label="Balances by Traveler" className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-[0.08em] text-muted">
                <th className="py-2 font-bold">Traveler</th>
                <th className="py-2 pl-1 text-right font-bold">Shares</th>
                <th className="py-2 pl-1 text-right font-bold">Repaid</th>
                <th className="py-2 pl-1 text-right font-bold">Balance</th>
                <th className="py-2 pl-1 font-bold">
                  <span className="sr-only">Status</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line border-t border-line">
              {travelers.map((row) => (
                // The whole row can be tapped; the name is a button so a keyboard can reach it too (its click reaches the row).
                <tr key={row.travelerId} onClick={() => onOpen(row.travelerId)} className="cursor-pointer align-top">
                  <td className={`break-words py-3 font-semibold ${row.active ? "" : "text-muted"}`}>
                    <button type="button" aria-label={`${row.name}'s Repayments`} className="text-left font-semibold underline decoration-line underline-offset-4">
                      {row.name}
                    </button>
                    {!row.active && <span className="block text-xs font-normal"> (deactivated)</span>}
                    {/* So the Conductor knows whose email to ask for, and who to nudge to open the app. */}
                    <span className="block text-xs font-normal text-muted"> {SIGN_IN_LABELS[row.signIn]}</span>
                  </td>
                  <td className={figure}>{formatAmount(row.shares)}</td>
                  <td className={figure}>{formatAmount(row.repaid)}</td>
                  <td className={`${figure} font-bold`}>
                    <BalanceAmount balance={row.balance} />
                  </td>
                  <td className="py-3 pl-1 text-right">
                    <StatusBadge status={row.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
