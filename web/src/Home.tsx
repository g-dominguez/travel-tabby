import { useCallback, useEffect, useState } from "react";
import { apiGet, apiSend, SignedOut } from "./api";
import type { Auth } from "./auth";
import { TripForm, type TripFields } from "./TripForm";
import type { Trip, TripSummary } from "./trips";
import { TripView } from "./TripView";

type Me = { email: string; isConductor: boolean };

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ok"; me: Me; trips: TripSummary[]; openTripId: string | null; creating: boolean };

/** The signed-in home: opens on the most recent Trip, with a switcher only when there's more than one. */
export function Home({ auth, onSignedOut }: { auth: Auth; onSignedOut: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    Promise.all([apiGet<Me>(auth, "/api/me"), apiGet<{ trips: TripSummary[] }>(auth, "/api/trips")])
      .then(([me, { trips }]) =>
        // The API lists Trips newest first, so the first is the most recent.
        setState({ kind: "ok", me, trips, openTripId: trips[0]?.id ?? null, creating: false }),
      )
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, onSignedOut]);

  const onTripChanged = useCallback(
    (changed: Trip) =>
      setState((s) =>
        s.kind === "ok"
          ? { ...s, trips: s.trips.map((t) => (t.id === changed.id ? { ...t, name: changed.name } : t)) }
          : s,
      ),
    [],
  );

  async function signOut() {
    await auth.signOut();
    onSignedOut();
  }

  async function create(fields: TripFields) {
    const trip = await apiSend<Trip>(auth, "POST", "/api/trips", fields);
    setState((s) => (s.kind === "ok" ? { ...s, trips: [trip, ...s.trips], openTripId: trip.id, creating: false } : s));
  }

  const setOk = (change: Partial<Extract<State, { kind: "ok" }>>) =>
    setState((s) => (s.kind === "ok" ? { ...s, ...change } : s));

  return (
    <div className="mt-6">
      {state.kind === "loading" && <p role="status">Loading…</p>}
      {state.kind === "error" && <p role="alert">Travel Tabby isn't reachable right now.</p>}
      {state.kind === "ok" && (
        <>
          <p className="text-sm text-gray-600">Signed in as {state.me.email}</p>

          {state.trips.length > 1 && !state.creating && (
            <label className="mt-4 block text-sm font-medium">
              Trip
              <select
                value={state.openTripId ?? ""}
                onChange={(event) => setOk({ openTripId: event.target.value })}
                className="mt-1 w-full rounded border border-gray-300 px-3 py-2"
              >
                {state.trips.map((trip) => (
                  <option key={trip.id} value={trip.id}>
                    {trip.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {state.creating ? (
            <TripForm onSubmit={create} onCancel={() => setOk({ creating: false })} />
          ) : state.openTripId ? (
            <TripView
              // A new TripView per Trip, so switching Trips also ends any preview.
              key={state.openTripId}
              auth={auth}
              tripId={state.openTripId} onSignedOut={onSignedOut} onChanged={onTripChanged} />
          ) : (
            <p className="mt-6 text-lg">No Trips yet.</p>
          )}

          {state.me.isConductor && !state.creating && (
            <button
              type="button"
              onClick={() => setOk({ creating: true })}
              className="mt-6 block rounded bg-teal-700 px-3 py-2 text-sm font-medium text-white"
            >
              {state.trips.length === 0 ? "Create a Trip" : "New Trip"}
            </button>
          )}
        </>
      )}
      <button type="button" onClick={signOut} className="mt-8 text-sm underline">
        Sign out
      </button>
    </div>
  );
}
