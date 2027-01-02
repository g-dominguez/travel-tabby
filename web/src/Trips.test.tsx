import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { memoryTripApi } from "./test/memoryTripApi";
import { renderHome } from "./test/renderTrip";
import { openTab } from "./testing";
import { Refused } from "./tripApi";

type Trip = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  currency: string;
  howToPay: string;
  roster: { id: string; name: string }[];
  viewer: { isConductor: boolean; travelerId: string; canWrite: boolean };
  travelers?: RosterTraveler[];
};

type RosterTraveler = {
  id: string;
  name: string;
  email: string | null;
  isConductor: boolean;
  active: boolean;
  signIn: "noEmail" | "notSignedIn" | "signedIn";
};

function trip(id: string, name: string, overrides: Partial<Trip> = {}): Trip {
  return {
    id,
    name,
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ id: "t0", name: "Olivia" }, { id: "t1", name: "Theo" }],
    viewer: { isConductor: true, travelerId: "olivia", canWrite: true },
    ...overrides,
  };
}

/** Signed in as Olivia, on the in-memory client. `trips` is newest first, as the API lists them. */
function fakeApi({ trips = [] as Trip[], isConductor = true } = {}) {
  const api = memoryTripApi({
    me: { email: "olivia@example.com", isConductor },
    trips: trips.map((trip) => ({
      trip,
      notes: { you: { id: "t0", canWrite: true } },
      checklist: { you: { id: "t0", canWrite: true, canManageGroupItems: false }, mine: [], shared: [] },
      derived: { balance: { totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] } },
    })),
  });
  renderHome(api);
  return api;
}

/** Waits for a Trip to open: its name in the header, and nothing left loading. */
async function tripOpened(name: string) {
  await screen.findByRole("heading", { name });
  await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

afterEach(() => vi.unstubAllGlobals());

test("a Conductor with no Trips creates one and lands on it", async () => {
  const api = fakeApi();

  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create a Trip" }));
  fill("Trip name", "Europe 2027");
  fill("Start date", "2027-06-01");
  fill("End date", "2027-06-15");
  fill("Currency", "usd");
  fill("How to pay me", "Venmo @olivia");
  fill("Your name", "Olivia");
  fireEvent.click(screen.getByRole("button", { name: "Create Trip" }));

  expect(await screen.findByRole("heading", { name: "Europe 2027" })).toBeInTheDocument();
  const [created] = await api.trips();
  expect(api.records(created.id).trip).toMatchObject({
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ name: "Olivia" }],
  });
});

test("the API's reason is shown when a Trip can't be created", async () => {
  const api = fakeApi();
  api.fail("createTrip", new Refused("name is required"));
  fireEvent.click(await screen.findByRole("button", { name: "Create a Trip" }));
  fill("Start date", "2027-06-01");
  fill("End date", "2027-06-15");
  fill("Your name", "Olivia");

  fireEvent.submit(screen.getByRole("button", { name: "Create Trip" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("name is required");
  expect(await api.trips()).toEqual([]);
});

test("someone who isn't a Conductor can't start creating a Trip", async () => {
  fakeApi({ isConductor: false });

  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create a Trip" })).not.toBeInTheDocument();
});

test("opens on the most recent Trip and shows its details and roster", async () => {
  fakeApi({ trips: [trip("japan", "Japan 2028"), trip("europe", "Europe 2027")] });

  await tripOpened("Japan 2028");
  await openTab("Trip");
  // On the Trip tab, as well as under the name in the header (and on Home, hidden behind another tab).
  const shown = within(screen.getByRole("main")).getAllByText("Jun 1 – Jun 15, 2027").filter((el) => !el.closest("[hidden]"));
  expect(shown).toHaveLength(1);
  expect(screen.getByText("Venmo @olivia")).toBeInTheDocument();
  const roster = screen.getByRole("list", { name: "Travelers" });
  expect(within(roster).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Olivia", "Theo"]);
});

test("the Trip switcher appears only for someone on more than one Trip, and switches", async () => {
  fakeApi({ trips: [trip("japan", "Japan 2028"), trip("europe", "Europe 2027")] });

  fireEvent.change(await screen.findByLabelText("Trip"), { target: { value: "europe" } });

  expect(await screen.findByRole("heading", { name: "Europe 2027" })).toBeInTheDocument();
});

test("no Trip switcher for someone on one Trip", async () => {
  fakeApi({ trips: [trip("europe", "Europe 2027")] });

  await tripOpened("Europe 2027");
  expect(screen.queryByLabelText("Trip")).not.toBeInTheDocument();
});

test("the Conductor edits a Trip's details, but not its currency", async () => {
  const api = fakeApi({ trips: [trip("europe", "Europe 2027")] });
  await openTab("Trip");
  fireEvent.click(await screen.findByRole("button", { name: "Edit Trip" }));

  expect(screen.queryByLabelText("Currency")).not.toBeInTheDocument();
  fill("Trip name", "Europe 2027 (final)");
  fill("How to pay me", "Zelle olivia@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByRole("heading", { name: "Europe 2027 (final)" })).toBeInTheDocument();
  expect(screen.getByText("Zelle olivia@example.com")).toBeInTheDocument();
  expect(api.records("europe").trip).toEqual({
    ...trip("europe", "Europe 2027 (final)"),
    howToPay: "Zelle olivia@example.com",
  });
});

test("a Traveler who isn't the Conductor sees no way to edit the Trip", async () => {
  fakeApi({ trips: [trip("europe", "Europe 2027", { viewer: { isConductor: false, travelerId: "theo", canWrite: true } })], isConductor: false });

  await tripOpened("Europe 2027");
  // On any tab, shown or not.
  expect(screen.queryByRole("button", { name: "Edit Trip", hidden: true })).not.toBeInTheDocument();
});

// The Conductor's roster (adding, renaming, deactivating and deleting Travelers) is tested in Roster.test.tsx.

test("a Traveler has no Trip tab, so no roster and no way to change it", async () => {
  fakeApi({ trips: [trip("europe", "Europe 2027", { viewer: { isConductor: false, travelerId: "theo", canWrite: true } })], isConductor: false });

  await tripOpened("Europe 2027");
  const tabs = screen.getByRole("navigation", { name: "Screens" });
  expect(within(tabs).queryByRole("button", { name: "Trip" })).not.toBeInTheDocument();
  // On any tab, shown or not.
  expect(screen.queryByRole("list", { name: "Travelers", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add Traveler", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^(Rename|Deactivate)/, hidden: true })).not.toBeInTheDocument();
});
