import { useEffect, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";

type Me = { email: string; isConductor: boolean };
type Trips = { trips: unknown[] };

type State = { kind: "loading" } | { kind: "ok"; me: Me; trips: unknown[] } | { kind: "error" };

export function Home({ auth, onSignedOut }: { auth: Auth; onSignedOut: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    Promise.all([apiGet<Me>(auth, "/api/me"), apiGet<Trips>(auth, "/api/trips")])
      .then(([me, { trips }]) => setState({ kind: "ok", me, trips }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, onSignedOut]);

  async function signOut() {
    await auth.signOut();
    onSignedOut();
  }

  return (
    <div className="mt-6">
      {state.kind === "loading" && <p role="status">Loading…</p>}
      {state.kind === "error" && <p role="alert">Travel Tabby isn't reachable right now.</p>}
      {state.kind === "ok" && (
        <>
          <p className="text-sm text-gray-600">Signed in as {state.me.email}</p>
          {state.trips.length === 0 && <p className="mt-6 text-lg">No Trips yet.</p>}
        </>
      )}
      <button type="button" onClick={signOut} className="mt-8 text-sm underline">
        Sign out
      </button>
    </div>
  );
}
