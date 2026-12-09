import { useEffect, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { formatAmount } from "./expenses";
import type { RepaymentStatus } from "./repayments";
import type { Trip } from "./trips";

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
    shares: number;
    repaid: number;
    /** Shares minus Repayments. Negative is a Credit. */
    balance: number;
    status: RepaymentStatus | null;
  }[];
};

/** The Trip's overall position, for its Conductor. Read-only. */
export function Dashboard({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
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
    <section aria-labelledby="dashboard" className="mt-6">
      <h3 id="dashboard" className="text-sm font-medium">
        Dashboard
      </h3>
      {state.kind === "loading" && <p role="status">Loading the dashboard…</p>}
      {state.kind === "error" && <p role="alert">Couldn't load the dashboard.</p>}
      {state.kind === "ok" && <DashboardDetails data={state.data} />}
    </section>
  );
}

function DashboardDetails({ data: { totals, travelers } }: { data: DashboardData }) {
  const lines: [string, number][] = [
    ["Total charged", totals.totalCharged],
    ["Your Shares", totals.conductorShares],
    ["Owed by others", totals.owedByOthers],
    ["Received", totals.received],
    ["Outstanding", totals.outstanding],
  ];
  return (
    <>
      <ul aria-label="Trip totals" className="mt-2 rounded border border-gray-200 p-3 text-sm">
        {lines.map(([label, cents]) => (
          <li key={label} className="flex justify-between">
            <span>{label}</span>
            <span>{formatAmount(cents)}</span>
          </li>
        ))}
      </ul>

      <div className="mt-4 overflow-x-auto">
        <table aria-label="Balances by Traveler" className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600">
              <th className="py-1 font-medium">Traveler</th>
              <th className="py-1 text-right font-medium">Shares</th>
              <th className="py-1 text-right font-medium">Repaid</th>
              <th className="py-1 text-right font-medium">Balance</th>
              <th className="py-1 pl-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {travelers.map((row) => (
              <tr key={row.travelerId}>
                <td className="py-1">
                  {row.name}
                  {!row.active && <span className="text-gray-500"> (deactivated)</span>}
                </td>
                <td className="py-1 text-right">{formatAmount(row.shares)}</td>
                <td className="py-1 text-right">{formatAmount(row.repaid)}</td>
                {/* A Credit is shown as a positive amount the Conductor owes back, never as a negative debt. */}
                <td className="py-1 text-right">
                  {row.balance < 0 ? `${formatAmount(-row.balance)} Credit` : formatAmount(row.balance)}
                </td>
                <td className="py-1 pl-3">{row.status ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
