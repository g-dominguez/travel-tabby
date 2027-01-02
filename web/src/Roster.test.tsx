import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { Roster } from "./Roster";
import { memoryTripApi, type MemoryTripApi, tripFor } from "./test/memoryTripApi";
import { Refused } from "./tripApi";
import type { RosterTraveler, Trip } from "./trips";

/** A Trip as its Conductor sees it: everyone's details, deactivated Travelers included. IDs are t0, t1, ... */
function managed(travelers: Partial<RosterTraveler>[]): Trip {
  const full = travelers.map((t, i) => ({
    id: `t${i}`,
    name: "",
    email: `${t.name?.toLowerCase()}@example.com`,
    isConductor: i === 0,
    active: true,
    signIn: i === 0 ? ("signedIn" as const) : t.email === null ? ("noEmail" as const) : ("notSignedIn" as const),
    ...t,
  }));
  return {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: full.filter((t) => t.active).map(({ id, name }) => ({ id, name })),
    viewer: { isConductor: true, travelerId: "olivia", canWrite: true },
    travelers: full,
  };
}

/** The Conductor's roster, holding the Trip each change answers with, as TripView does. */
function showRoster(travelers: Partial<RosterTraveler>[]) {
  const api = memoryTripApi({ trips: [{ trip: managed(travelers) }] });
  function Harness() {
    const [trip, setTrip] = useState(api.records("europe").trip);
    return <Roster api={tripFor(api, "europe")} trip={trip} onChanged={setTrip} />;
  }
  render(<Harness />);
  return api;
}

/** The Travelers as the fake now holds them. */
const stored = (api: MemoryTripApi) => api.records("europe").trip.travelers!;

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function rosterRows() {
  return within(screen.getByRole("list", { name: "Travelers" }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector("[data-name]")?.textContent + " | " + li.querySelector("[data-detail]")?.textContent);
}

afterEach(() => vi.unstubAllGlobals());

test("the Conductor sees each Traveler's email and status", () => {
  showRoster([{ name: "Olivia" }, { name: "Theo" }, { name: "Max", active: false }]);

  expect(rosterRows()).toEqual([
    "Olivia | olivia@example.com · Conductor",
    "Theo | theo@example.com · Not signed in yet",
    "Max | max@example.com · Not signed in yet · Deactivated",
  ]);
  expect(screen.queryByRole("button", { name: "Deactivate Olivia" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reactivate Max" })).toBeInTheDocument();
});

test("the Conductor adds a Traveler by name and email", async () => {
  const api = showRoster([{ name: "Olivia" }]);

  expect(screen.getByText(/No email is sent/)).toBeInTheDocument();
  fill("Name", "Theo");
  fill("Email", "theo@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Add Traveler" }));

  expect(await screen.findByText(/^theo@example\.com/)).toBeInTheDocument();
  expect(stored(api).at(-1)).toMatchObject({ name: "Theo", email: "theo@example.com" });
  expect(screen.getByLabelText("Name")).toHaveValue("");
  expect(screen.getByLabelText("Email")).toHaveValue("");
});

test("the Conductor adds a Traveler by name only, shown as having no email yet", async () => {
  const api = showRoster([{ name: "Olivia" }]);

  fill("Name", "Sam");
  fireEvent.click(screen.getByRole("button", { name: "Add Traveler" }));

  await waitFor(() => expect(rosterRows()).toEqual(["Olivia | olivia@example.com · Conductor", "Sam | No email yet"]));
  expect(stored(api).at(-1)).toMatchObject({ name: "Sam", email: "" });
});

test("the Conductor sees who has signed in, and can't change a signed-in Traveler's email", () => {
  showRoster([{ name: "Olivia" }, { name: "Theo", signIn: "signedIn" }, { name: "Uma" }, { name: "Sam", email: null }]);

  expect(rosterRows()).toEqual([
    "Olivia | olivia@example.com · Conductor",
    "Theo | theo@example.com · Signed in",
    "Uma | uma@example.com · Not signed in yet",
    "Sam | No email yet",
  ]);
  // It's how they sign in, so changing it would cut them off.
  expect(screen.queryByRole("button", { name: /email for Theo/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Change email for Uma" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add email for Sam" })).toBeInTheDocument();
});

test("the Conductor adds an email to a Traveler who has none, and changes one that's wrong", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Sam", email: null }, { name: "Theo", email: "theo@exmaple.com" }]);
  expect(screen.queryByRole("button", { name: /email for Olivia/ })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Add email for Sam" }));
  fill("Email for Sam", "sam@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Save email" }));
  await screen.findByText(/^sam@example\.com/);

  fireEvent.click(screen.getByRole("button", { name: "Change email for Theo" }));
  expect(screen.getByLabelText("Email for Theo")).toHaveValue("theo@exmaple.com");
  fill("Email for Theo", "theo@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Save email" }));

  await screen.findByText(/^theo@example\.com/);
  expect(stored(api).map((t) => t.email)).toEqual(["olivia@example.com", "sam@example.com", "theo@example.com"]);
});

test("the API's reason is shown when a Traveler can't be added", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Theo" }]);
  api.fail("addTraveler", new Refused("someone with that email is already on this Trip"));

  fill("Name", "Theodore");
  fill("Email", "theo@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Add Traveler" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("someone with that email is already on this Trip");
  expect(screen.getByLabelText("Name")).toHaveValue("Theodore");
});

test("the Conductor renames a Traveler", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Theo" }]);
  fireEvent.click(screen.getByRole("button", { name: "Rename Theo" }));

  fill("New name for Theo", "Theodore");
  fireEvent.click(screen.getByRole("button", { name: "Save name" }));

  expect(await screen.findByRole("button", { name: "Rename Theodore" })).toBeInTheDocument();
  expect(stored(api)[1]).toMatchObject({ id: "t1", name: "Theodore" });
});

test("the Conductor deactivates a Traveler once they confirm, and reactivates them without asking", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Theo" }]);
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  fireEvent.click(screen.getByRole("button", { name: "Deactivate Theo" }));
  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm.mock.calls[0]).toEqual([
    "Deactivate Theo? They keep their Shares and can still sign in, but can't be added to new Expenses or get new Repayments. You can reactivate them later.",
  ]);
  await screen.findByRole("button", { name: "Reactivate Theo" });
  expect(stored(api)[1].active).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Reactivate Theo" }));

  expect(await screen.findByRole("button", { name: "Deactivate Theo" })).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledOnce(); // reactivating didn't ask
  expect(stored(api)[1].active).toBe(true);
});

test("cancelling a deactivation keeps the Traveler active and sends nothing", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Theo" }]);
  vi.stubGlobal("confirm", vi.fn(() => false));

  fireEvent.click(screen.getByRole("button", { name: "Deactivate Theo" }));
  // Give a request, had one been started, time to go out and come back.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  expect(screen.getByRole("button", { name: "Deactivate Theo" })).toBeInTheDocument();
  expect(stored(api)[1].active).toBe(true);
});

test("the Conductor deletes a deactivated Traveler once they confirm", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Theo" }, { name: "Max", active: false }]);
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  expect(screen.queryByRole("button", { name: "Delete Theo" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete Olivia" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Delete Max" }));

  await waitFor(() => expect(screen.queryByText("Max")).not.toBeInTheDocument());
  expect(confirm.mock.calls[0]).toEqual([
    "Delete Max? They'll be gone from this Trip for good. Only someone added by mistake, with no Shares or Repayments, can be deleted.",
  ]);
  expect(stored(api).map((t) => t.id)).toEqual(["t0", "t1"]);
});

test("a refused delete shows the API's reason and keeps the Traveler", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Max", active: false }]);
  const reason = "Remove them from: Hotel. Delete their Repayments: 50.00 USD on Mar 3, 2027.";
  api.fail("deleteTraveler", new Refused(reason));
  vi.stubGlobal("confirm", vi.fn(() => true));

  fireEvent.click(screen.getByRole("button", { name: "Delete Max" }));

  expect(await screen.findByText(reason)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete Max" })).toBeInTheDocument();
});

test("cancelling a delete keeps the Traveler and sends nothing", async () => {
  const api = showRoster([{ name: "Olivia" }, { name: "Max", active: false }]);
  vi.stubGlobal("confirm", vi.fn(() => false));

  fireEvent.click(screen.getByRole("button", { name: "Delete Max" }));
  // Give a request, had one been started, time to go out and come back.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  expect(screen.getByRole("button", { name: "Delete Max" })).toBeInTheDocument();
  expect(stored(api).map((t) => t.id)).toEqual(["t0", "t1"]);
});
