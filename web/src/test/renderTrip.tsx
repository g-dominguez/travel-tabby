import { render } from "@testing-library/react";
import { createAuth } from "../auth";
import { TripView } from "../TripView";
import type { MemoryTripApi } from "./memoryTripApi";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

/** A Storage with nothing in it, so the screens still on auth (until #165) find nobody signed in and ask nothing. */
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
 */
export function renderTrip(api: MemoryTripApi, tripId = "europe") {
  const client = () => api;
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
