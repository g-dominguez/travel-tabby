import { useEffect, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { formatAmount } from "./expenses";
import type { MyBalance as MyBalanceData, Repayment } from "./repayments";
import { formatDate, formatMoment, type Trip } from "./trips";

/** A Traveler's own Balance: what they owe the Conductor, what they've repaid, and how to pay. Read-only. */
export function MyBalance({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; data: MyBalanceData }>({
    kind: "loading",
  });
  const path = `/api/trips/${trip.id}/balance`;

  useEffect(() => {
    apiGet<MyBalanceData>(auth, path)
      .then((data) => setState({ kind: "ok", data }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  return (
    <section aria-labelledby="my-balance" className="mt-6">
      <h3 id="my-balance" className="text-sm font-medium">
        My Balance
      </h3>
      {state.kind === "loading" && <p role="status">Loading your Balance…</p>}
      {state.kind === "error" && <p role="alert">Couldn't load your Balance.</p>}
      {state.kind === "ok" && <BalanceDetails data={state.data} />}

      <h4 className="mt-4 text-sm font-medium">How to pay</h4>
      <p className="mt-1 whitespace-pre-wrap">{trip.howToPay || "Not set yet."}</p>
    </section>
  );
}

function BalanceDetails({ data }: { data: MyBalanceData }) {
  const credit = data.balance < 0;
  return (
    <>
      <ul aria-label="Your Balance" className="mt-2 rounded border border-gray-200 p-3 text-sm">
        <li className="flex justify-between">
          <span>Your Shares</span>
          <span>{formatAmount(data.totalShares)}</span>
        </li>
        <li className="flex justify-between">
          <span>Repaid</span>
          <span>{formatAmount(data.totalRepaid)}</span>
        </li>
        <li className="mt-1 flex justify-between border-t border-gray-200 pt-1 font-medium">
          {/* A Credit is shown as a positive amount the Conductor owes back, never as a negative debt. */}
          <span>{credit ? "Your Credit" : "You owe"}</span>
          <span>{formatAmount(Math.abs(data.balance))}</span>
        </li>
      </ul>
      {data.status && (
        <p className="mt-2">
          <span className="rounded bg-teal-50 px-2 py-1 text-sm font-medium text-teal-800">{data.status}</span>
        </p>
      )}

      <h4 className="mt-4 text-sm font-medium">Your Repayments</h4>
      {data.repayments.length === 0 ? (
        <p className="mt-1 text-sm text-gray-600">No Repayments yet.</p>
      ) : (
        <ul aria-label="Your Repayments" className="mt-1 divide-y divide-gray-200">
          {data.repayments.map((repayment) => (
            <RepaymentRow key={repayment.id} repayment={repayment} />
          ))}
        </ul>
      )}
    </>
  );
}

function RepaymentRow({ repayment }: { repayment: Repayment }) {
  return (
    <li className="py-2 text-sm">
      <div className="flex justify-between gap-2">
        <span>
          {formatDate(repayment.date)}
          {repayment.method && ` · ${repayment.method}`}
        </span>
        <span className="font-medium">{formatAmount(repayment.amount)}</span>
      </div>
      {repayment.note && <p className="whitespace-pre-wrap text-gray-700">{repayment.note}</p>}
      <p className="text-xs text-gray-500">Updated {formatMoment(repayment.lastUpdated)}</p>
    </li>
  );
}
