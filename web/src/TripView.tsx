import { useEffect, useState } from "react";
import { apiGet, apiSend, SignedOut } from "./api";
import type { Auth } from "./auth";
import { TripForm, type TripFields } from "./TripForm";
import { Dashboard } from "./Dashboard";
import { Expenses, MyExpenses } from "./ExpenseList";
import { MyBalance } from "./MyBalance";
import { Repayments } from "./RepaymentList";
import { Roster } from "./Roster";
import { dateRange, type Trip } from "./trips";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ok"; trip: Trip; editing: boolean };

/** One Trip: its details and roster, and an Edit button for its Conductor. */
export function TripView({
  auth,
  tripId,
  onSignedOut,
  onChanged,
}: {
  auth: Auth;
  tripId: string;
  onSignedOut: () => void;
  onChanged: (trip: Trip) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    setState({ kind: "loading" });
    apiGet<Trip>(auth, `/api/trips/${tripId}`)
      .then((trip) => setState({ kind: "ok", trip, editing: false }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, tripId, onSignedOut]);

  if (state.kind === "loading") return <p role="status" className="mt-6">Loading…</p>;
  if (state.kind === "error") return <p role="alert" className="mt-6">Couldn't load this Trip.</p>;

  const { trip } = state;
  if (state.editing) {
    async function save({ name, startDate, endDate, howToPay }: TripFields) {
      const saved = await apiSend<Trip>(auth, "PATCH", `/api/trips/${trip.id}`, { name, startDate, endDate, howToPay });
      setState({ kind: "ok", trip: saved, editing: false });
      onChanged(saved);
    }
    return <TripForm trip={trip} onSubmit={save} onCancel={() => setState({ ...state, editing: false })} />;
  }

  return (
    <section className="mt-6">
      <h2 className="text-xl font-semibold">{trip.name}</h2>
      <p className="text-sm text-gray-600">{dateRange(trip.startDate, trip.endDate)}</p>
      <p className="mt-1 text-xs text-gray-600">Amounts in {trip.currency}</p>

      {/* A Traveler sees how to pay inside My Balance, next to what they owe. */}
      {trip.viewer.isConductor ? (
        <>
          <Dashboard auth={auth} trip={trip} onSignedOut={onSignedOut} />
          <h3 className="mt-6 text-sm font-medium">How to pay</h3>
          <p className="mt-1 whitespace-pre-wrap">{trip.howToPay || "Not set yet."}</p>
        </>
      ) : (
        <MyBalance auth={auth} trip={trip} onSignedOut={onSignedOut} />
      )}

      <Roster
        auth={auth}
        trip={trip}
        onChanged={(changed) => setState({ kind: "ok", trip: changed, editing: false })}
      />

      {trip.viewer.isConductor ? (
        <>
          <Expenses auth={auth} trip={trip} onSignedOut={onSignedOut} />
          <Repayments auth={auth} trip={trip} onSignedOut={onSignedOut} />
        </>
      ) : (
        <MyExpenses auth={auth} trip={trip} onSignedOut={onSignedOut} />
      )}

      {trip.viewer.isConductor && (
        <button
          type="button"
          onClick={() => setState({ ...state, editing: true })}
          className="mt-6 rounded border border-gray-300 px-3 py-2 text-sm"
        >
          Edit Trip
        </button>
      )}
    </section>
  );
}
