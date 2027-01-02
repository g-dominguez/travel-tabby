import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

type Trip = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  currency: string;
  howToPay: string;
  roster: { name: string }[];
  viewer: { isConductor: boolean };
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
    roster: [{ name: "Olivia" }, { name: "Theo" }],
    viewer: { isConductor: true },
    ...overrides,
  };
}

/** Already signed in: a stored, unexpired ID token. */
function signedIn() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
}

/** Stands in for our API. `trips` is newest first, as the API lists them. */
function fakeApi({ trips = [] as Trip[], isConductor = true } = {}) {
  const sent: { method: string; url: string; body: any }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      if (url === "/config.json") return Response.json(CONFIG);
      sent.push({ method, url, body });
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor });
      if (url === "/api/trips" && method === "GET") {
        return Response.json({
          trips: trips.map(({ id, name, startDate, endDate }) => ({ id, name, startDate, endDate })),
        });
      }
      if (url === "/api/trips" && method === "POST") {
        if (!body.name) return Response.json({ error: "name is required" }, { status: 400 });
        const { conductorName, ...details } = body;
        const created = trip("new-trip", body.name, { ...details, roster: [{ name: conductorName }] });
        trips.unshift(created);
        return Response.json(created, { status: 201 });
      }
      if (url.endsWith("/expenses") && method === "GET") {
        // Like the real API: a Traveler who isn't the Conductor also gets their by-Category breakdown.
        return Response.json(isConductor ? { expenses: [] } : { expenses: [], byCategory: [] });
      }
      if (url.endsWith("/repayments") && method === "GET") return Response.json({ repayments: [] });
      if (url.endsWith("/forwarding") && method === "GET") return Response.json({ address: null, receivesEmail: true });
      if (url.endsWith("/notes") && method === "GET") return Response.json({ you: { id: "t0", canWrite: true }, notes: [] });
      if (url.endsWith("/checklist") && method === "GET") return Response.json({ you: { id: "t0", canWrite: true, canManageGroupItems: false }, mine: [], shared: [], groupItems: [] });
      if (url.endsWith("/dashboard") && method === "GET") return Response.json({ totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 }, travelers: [] });
      if (url.endsWith("/balance") && method === "GET") {
        return Response.json({ totalShares: 0, totalRepaid: 0, balance: 0, howToPay: "", repayments: [] });
      }
      const found = trips.find((t) => url === `/api/trips/${t.id}`);
      if (found && method === "GET") return Response.json(found);
      if (found && method === "PATCH") {
        Object.assign(found, body);
        return Response.json(found);
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { sent };
}

/** Waits for a Trip to open: its name in the header, and nothing left loading. */
async function tripOpened(name: string) {
  await screen.findByRole("heading", { name });
  await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  localStorage.clear();
  signedIn();
});
afterEach(() => vi.unstubAllGlobals());

test("a Conductor with no Trips creates one and lands on it", async () => {
  const { sent } = fakeApi();
  render(<App />);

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
  expect(sent.find((c) => c.method === "POST")?.body).toEqual({
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    conductorName: "Olivia",
  });
});

test("the API's reason is shown when a Trip can't be created", async () => {
  fakeApi();
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Create a Trip" }));
  fill("Start date", "2027-06-01");
  fill("End date", "2027-06-15");
  fill("Your name", "Olivia");

  fireEvent.submit(screen.getByRole("button", { name: "Create Trip" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("name is required");
});

test("someone who isn't a Conductor can't start creating a Trip", async () => {
  fakeApi({ isConductor: false });
  render(<App />);

  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create a Trip" })).not.toBeInTheDocument();
});

test("opens on the most recent Trip and shows its details and roster", async () => {
  fakeApi({ trips: [trip("japan", "Japan 2028"), trip("europe", "Europe 2027")] });
  render(<App />);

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
  render(<App />);

  fireEvent.change(await screen.findByLabelText("Trip"), { target: { value: "europe" } });

  expect(await screen.findByRole("heading", { name: "Europe 2027" })).toBeInTheDocument();
});

test("no Trip switcher for someone on one Trip", async () => {
  fakeApi({ trips: [trip("europe", "Europe 2027")] });
  render(<App />);

  await tripOpened("Europe 2027");
  expect(screen.queryByLabelText("Trip")).not.toBeInTheDocument();
});

test("the Conductor edits a Trip's details, but not its currency", async () => {
  const { sent } = fakeApi({ trips: [trip("europe", "Europe 2027")] });
  render(<App />);
  await openTab("Trip");
  fireEvent.click(await screen.findByRole("button", { name: "Edit Trip" }));

  expect(screen.queryByLabelText("Currency")).not.toBeInTheDocument();
  fill("Trip name", "Europe 2027 (final)");
  fill("How to pay me", "Zelle olivia@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByRole("heading", { name: "Europe 2027 (final)" })).toBeInTheDocument();
  expect(screen.getByText("Zelle olivia@example.com")).toBeInTheDocument();
  expect(sent.find((c) => c.method === "PATCH")).toEqual({
    method: "PATCH",
    url: "/api/trips/europe",
    body: {
      name: "Europe 2027 (final)",
      startDate: "2027-06-01",
      endDate: "2027-06-15",
      howToPay: "Zelle olivia@example.com",
    },
  });
});

test("a Traveler who isn't the Conductor sees no way to edit the Trip", async () => {
  fakeApi({ trips: [trip("europe", "Europe 2027", { viewer: { isConductor: false } })], isConductor: false });
  render(<App />);

  await tripOpened("Europe 2027");
  // On any tab, shown or not.
  expect(screen.queryByRole("button", { name: "Edit Trip", hidden: true })).not.toBeInTheDocument();
});

// The Conductor's roster (adding, renaming, deactivating and deleting Travelers) is tested in Roster.test.tsx.

test("a Traveler has no Trip tab, so no roster and no way to change it", async () => {
  fakeApi({ trips: [trip("europe", "Europe 2027", { viewer: { isConductor: false } })], isConductor: false });
  render(<App />);

  await tripOpened("Europe 2027");
  const tabs = screen.getByRole("navigation", { name: "Screens" });
  expect(within(tabs).queryByRole("button", { name: "Trip" })).not.toBeInTheDocument();
  // On any tab, shown or not.
  expect(screen.queryByRole("list", { name: "Travelers", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add Traveler", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^(Rename|Deactivate)/, hidden: true })).not.toBeInTheDocument();
});
