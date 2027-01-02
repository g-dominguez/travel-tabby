/*
 * PROTOTYPE for #155, throwaway: lives on branch 155-expenses-tab-prototype and is never merged.
 *
 * The real signed-in app (header, Trip tabs, Home, Itinerary) on the in-memory Trip client, signed in
 * as Maya, a Traveler. Only the Expenses tab's content is swapped, by ?variant=A|B|C (see TripView).
 * Nothing is saved anywhere: every button that would write just says so.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createAuth } from "../auth";
import { Home } from "../Home";
import { memoryTripApi } from "../test/memoryTripApi";
import { ROSTER, TRIP_ID } from "./data";
import "../index.css";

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

const api = memoryTripApi({
  me: { email: "maya@example.com", isConductor: false },
  trips: [
    {
      trip: {
        id: TRIP_ID,
        name: "Lisbon & Porto",
        startDate: "2027-06-01",
        endDate: "2027-06-12",
        currency: "USD",
        howToPay: "Venmo @olivia-t, or Zelle to olivia@example.com",
        roster: ROSTER,
        viewer: { isConductor: false },
      },
    },
  ],
});

const auth = createAuth({ region: "us-east-1", userPoolId: "us-east-1_proto", userPoolClientId: "proto" }, emptyStorage());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Home auth={auth} onSignedOut={() => {}} client={() => api} />
  </StrictMode>,
);
