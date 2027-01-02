import { render } from "@testing-library/react";
import { type Auth, createAuth } from "../auth";
import { Home } from "../Home";
import type { TripApi } from "../tripApi";
import { TripView } from "../TripView";
import type { MemoryTripApi } from "./memoryTripApi";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

/** A Storage with nothing in it: every screen asks through the client, so nobody needs to be signed in. */
function emptyStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
}

const nothing = () => {};

/**
 * One Trip's screens, fed by the in-memory client: for tests of what happens across them, such as
 * the Dashboard loading again after a Repayment. A test of one screen renders that screen instead.
 *
 * The in-memory client ignores preview (ADR 0013), so a test that previews as a Traveler gives that
 * Traveler's own client in `previews`, seeded with what the API would answer them.
 */
export function renderTrip(api: MemoryTripApi, { tripId = "europe", previews = {} as Record<string, MemoryTripApi> } = {}) {
  const client = clientFor(api, previews);
  return render(
    <TripView
      auth={createAuth(CONFIG, emptyStorage())}
      tripId={tripId}
      onSignedOut={nothing}
      onChanged={nothing}
      onPreviewing={nothing}
      tripControls={null}
      client={client}
    />,
  );
}

/**
 * The signed-in home, fed by the in-memory client: the Trip switcher, New Trip and Sign out around
 * the open Trip's screens. Previews work as in renderTrip.
 */
export function renderHome(api: MemoryTripApi, { previews = {} as Record<string, MemoryTripApi> } = {}) {
  return render(<Home auth={createAuth(CONFIG, emptyStorage())} onSignedOut={nothing} client={clientFor(api, previews)} />);
}

/** Makes the client from a sign-in, as tripApi does: the Conductor's own, or during a preview the previewed Traveler's. */
function clientFor(api: MemoryTripApi, previews: Record<string, MemoryTripApi>): (auth: Auth) => TripApi {
  return (auth) => {
    if (!auth.previewAs) return api;
    const previewed = previews[auth.previewAs];
    if (!previewed) throw new Error(`no client for a preview as ${auth.previewAs}: give one in previews`);
    return previewed;
  };
}
