import { useEffect, useState } from "react";
import partyCats from "./assets/party-cats.webp";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { formatAmount } from "./expenses";
import type { MyBalance as MyBalanceData, Repayment } from "./repayments";
import { StubItem, Ticket } from "./Ticket";
import { label, Loading, Problem } from "./ui";
import { formatDate, formatMoment, type Trip } from "./trips";

/**
 * A Traveler's Balance, on their Home tab below the Overview: the party cats, a ticket with what they owe the Conductor (or their
 * Credit), how to pay, and the Repayments they've made. Read-only.
 */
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
    <section aria-labelledby="my-balance">
      <h2 id="my-balance" className="sr-only">
        My Balance
      </h2>
      {/* Decorative, so no alt text. Cropped to the cats; nothing is ever written on it. */}
      <img src={partyCats} alt="" className="h-36 w-full rounded-3xl object-cover object-[50%_80%] shadow-lg" />

      <div className="mt-4">
        {state.kind === "loading" && <Loading>Loading your Balance…</Loading>}
        {state.kind === "error" && <Problem>Couldn't load your Balance.</Problem>}
        {state.kind === "ok" && <BalanceTicket data={state.data} currency={trip.currency} />}
      </div>

      <section aria-labelledby="how-to-pay" className="mt-4 rounded-3xl bg-brand p-5 text-white">
        <h3 id="how-to-pay" className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/70">
          How to pay
        </h3>
        <p className="mt-2 whitespace-pre-wrap text-sm">{trip.howToPay || "Not set yet."}</p>
      </section>

      {state.kind === "ok" && <YourRepayments repayments={state.data.repayments} />}
    </section>
  );
}

/** The Balance as a ticket, with Shares, Repaid and Repayment Status on its stub. */
function BalanceTicket({ data, currency }: { data: MyBalanceData; currency: string }) {
  return (
    <Ticket
      name="Your Balance"
      // A Credit is shown as a positive amount the Conductor owes back, never as a negative debt.
      headline={data.balance < 0 ? "Your Credit" : "You owe"}
      amount={formatAmount(Math.abs(data.balance))}
      currency={currency}
      columns={3}
    >
      <StubItem name="Shares" value={formatAmount(data.totalShares)} />
      <StubItem name="Repaid" value={formatAmount(data.totalRepaid)} />
      {data.status && (
        <li>
          <span className={`block ${label}`}>Status</span>
          <span className="mt-1 inline-block rounded-full bg-accent-text px-2 py-0.5 text-xs font-bold text-white">
            {data.status}
          </span>
        </li>
      )}
    </Ticket>
  );
}

function YourRepayments({ repayments }: { repayments: Repayment[] }) {
  return (
    <>
      <h3 className={`mt-6 ${label}`}>Your Repayments</h3>
      {repayments.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No Repayments yet.</p>
      ) : (
        <ul aria-label="Your Repayments" className="mt-2 space-y-2">
          {repayments.map((repayment) => (
            <RepaymentRow key={repayment.id} repayment={repayment} />
          ))}
        </ul>
      )}
    </>
  );
}

function RepaymentRow({ repayment }: { repayment: Repayment }) {
  return (
    <li className="flex items-start gap-3 rounded-2xl bg-white p-4 text-sm">
      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bg font-bold">
        ✓
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{repayment.method || "Repayment"}</p>
        <p className="text-xs text-muted">{formatDate(repayment.date)}</p>
        {repayment.note && <p className="mt-1 whitespace-pre-wrap">{repayment.note}</p>}
        <p className="mt-1 text-xs text-muted">Updated {formatMoment(repayment.lastUpdated)}</p>
      </div>
      <span className="font-mono font-bold tabular-nums">{formatAmount(repayment.amount)}</span>
    </li>
  );
}
