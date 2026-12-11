import { useCallback, useEffect, useState } from "react";
import { apiGet, apiSend, SignedOut } from "./api";
import type { Auth } from "./auth";
import { Logo } from "./Cat";
import { Content, Shell } from "./Shell";
import { TripForm, type TripFields } from "./TripForm";
import { dateRange, type Trip, type TripSummary } from "./trips";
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

  // The header shows the Trip's name and dates from this list, so an edit updates them here too.
  const onTripChanged = useCallback(
    ({ id, name, startDate, endDate }: Trip) =>
      setState((s) =>
        s.kind === "ok"
          ? { ...s, trips: s.trips.map((t) => (t.id === id ? { ...t, name, startDate, endDate } : t)) }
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

  if (state.kind !== "ok") {
    return (
      <main className="min-h-screen bg-bg text-brand">
        <div className="mx-auto flex max-w-md items-center gap-3 p-6">
          <Logo />
          {state.kind === "loading" && <p role="status">Loading…</p>}
          {state.kind === "error" && <p role="alert">Travel Tabby isn't reachable right now.</p>}
        </div>
      </main>
    );
  }

  const setOk = (change: Partial<Extract<State, { kind: "ok" }>>) =>
    setState((s) => (s.kind === "ok" ? { ...s, ...change } : s));
  const open = state.creating ? undefined : state.trips.find((t) => t.id === state.openTripId);

  // Switching Trips and starting a new one: shown on the Trip's own screen, or alone if there's no Trip.
  const tripControls = (
    <>
      {state.trips.length > 1 && (
        <label className="mt-6 block text-sm font-medium">
          Trip
          <select
            value={state.openTripId ?? ""}
            onChange={(event) => setOk({ openTripId: event.target.value })}
            className="mt-1 w-full rounded border border-line bg-white px-3 py-2"
          >
            {state.trips.map((trip) => (
              <option key={trip.id} value={trip.id}>
                {trip.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {state.me.isConductor && (
        <button
          type="button"
          onClick={() => setOk({ creating: true })}
          className="mt-6 block rounded bg-brand px-3 py-2 text-sm font-medium text-white"
        >
          {state.trips.length === 0 ? "Create a Trip" : "New Trip"}
        </button>
      )}
    </>
  );

  return (
    <Shell
      title={open?.name ?? "Travel Tabby"}
      subtitle={open && dateRange(open.startDate, open.endDate)}
      email={state.me.email}
      onSignOut={signOut}
    >
      {state.creating ? (
        <Content>
          <TripForm onSubmit={create} onCancel={() => setOk({ creating: false })} />
        </Content>
      ) : open ? (
        <TripView
          // A new TripView per Trip, so switching Trips also ends any preview.
          key={open.id}
          auth={auth}
          tripId={open.id}
          onSignedOut={onSignedOut}
          onChanged={onTripChanged}
          tripControls={tripControls}
        />
      ) : (
        <Content>
          <p className="text-lg">No Trips yet.</p>
          {tripControls}
        </Content>
      )}
    </Shell>
  );
}
