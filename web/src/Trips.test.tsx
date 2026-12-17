import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

/** Like the real API: with no email they can't sign in yet; the Conductor always has. */
function signInOf(t: Pick<RosterTraveler, "email" | "isConductor">): RosterTraveler["signIn"] {
  return t.isConductor ? "signedIn" : t.email ? "notSignedIn" : "noEmail";
}

/** What the Conductor sees: everyone's details, deactivated Travelers included. */
function managed(id: string, name: string, travelers: Partial<RosterTraveler>[]): Trip {
  const full = travelers.map((t, i) => {
    const traveler = { id: `t${i}`, name: "", email: `${t.name?.toLowerCase()}@example.com`, isConductor: i === 0, active: true, ...t };
    return { signIn: signInOf(traveler), ...traveler };
  });
  return trip(id, name, { travelers: full, roster: full.filter((t) => t.active).map((t) => ({ name: t.name })) });
}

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
function fakeApi({ trips = [] as Trip[], isConductor = true, refuseDelete = null as string | null } = {}) {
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
      if (url.endsWith("/notes") && method === "GET") return Response.json({ you: { id: "t0", canWrite: true }, mine: null, shared: [] });
      if (url.endsWith("/checklist") && method === "GET") return Response.json({ you: { id: "t0", canWrite: true, canManageGroupItems: false }, mine: [], shared: [], groupItems: [] });
      if (url.endsWith("/dashboard") && method === "GET") return Response.json({ totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 }, travelers: [] });
      if (url.endsWith("/balance") && method === "GET") {
        return Response.json({ totalShares: 0, totalRepaid: 0, balance: 0, status: null, howToPay: "", repayments: [] });
      }
      const onTrip = trips.find((t) => url.startsWith(`/api/trips/${t.id}/travelers`));
      if (onTrip) {
        const travelers = onTrip.travelers!;
        if (method === "POST") {
          if (travelers.some((t) => t.email === body.email.toLowerCase())) {
            return Response.json({ error: "someone with that email is already on this Trip" }, { status: 400 });
          }
          // Like the real API: a blank email means none yet.
          const email = body.email?.trim() ? body.email.toLowerCase() : null;
          travelers.push({ id: `t${travelers.length}`, isConductor: false, active: true, ...body, email, signIn: signInOf({ email, isConductor: false }) });
        } else if (method === "DELETE") {
          if (refuseDelete) return Response.json({ error: refuseDelete }, { status: 400 });
          travelers.splice(travelers.findIndex((t) => url.endsWith(`/travelers/${t.id}`)), 1);
        } else {
          const changed = Object.assign(travelers.find((t) => url.endsWith(`/travelers/${t.id}`))!, body);
          changed.signIn = changed.signIn === "noEmail" ? signInOf(changed) : changed.signIn;
        }
        onTrip.roster = travelers.filter((t) => t.active).map((t) => ({ name: t.name }));
        return Response.json(onTrip, { status: method === "POST" ? 201 : 200 });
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

function rosterRows() {
  return within(screen.getByRole("list", { name: "Travelers" }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector("[data-name]")?.textContent + " | " + li.querySelector("[data-detail]")?.textContent);
}

test("the Conductor sees each Traveler's email and status", async () => {
  fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }, { name: "Theo" }, { name: "Max", active: false }])] });
  render(<App />);

  await tripOpened("Europe 2027");
  await openTab("Trip");

  expect(rosterRows()).toEqual([
    "Olivia | olivia@example.com · Conductor",
    "Theo | theo@example.com · Not signed in yet",
    "Max | max@example.com · Not signed in yet · Deactivated",
  ]);
  expect(screen.queryByRole("button", { name: "Deactivate Olivia" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reactivate Max" })).toBeInTheDocument();
});

test("the Conductor adds a Traveler by name and email", async () => {
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }])] });
  render(<App />);
  await tripOpened("Europe 2027");
  await openTab("Trip");

  expect(screen.getByText(/No email is sent/)).toBeInTheDocument();
  fill("Name", "Theo");
  fill("Email", "theo@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Add Traveler" }));

  expect(await screen.findByText(/^theo@example\.com/)).toBeInTheDocument();
  expect(sent.find((c) => c.method === "POST")).toEqual({
    method: "POST",
    url: "/api/trips/europe/travelers",
    body: { name: "Theo", email: "theo@example.com" },
  });
  expect(screen.getByLabelText("Name")).toHaveValue("");
  expect(screen.getByLabelText("Email")).toHaveValue("");
});

test("the Conductor adds a Traveler by name only, shown as having no email yet", async () => {
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }])] });
  render(<App />);
  await tripOpened("Europe 2027");
  await openTab("Trip");

  fill("Name", "Sam");
  fireEvent.click(screen.getByRole("button", { name: "Add Traveler" }));

  await waitFor(() => expect(rosterRows()).toEqual(["Olivia | olivia@example.com · Conductor", "Sam | No email yet"]));
  expect(sent.find((c) => c.method === "POST")?.body).toEqual({ name: "Sam", email: "" });
});

test("the Conductor sees who has signed in, and can't change a signed-in Traveler's email", async () => {
  const travelers = [{ name: "Olivia" }, { name: "Theo", signIn: "signedIn" as const }, { name: "Uma" }, { name: "Sam", email: null }];
  fakeApi({ trips: [managed("europe", "Europe 2027", travelers)] });
  render(<App />);
  await tripOpened("Europe 2027");
  await openTab("Trip");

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
  const { sent } = fakeApi({
    trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }, { name: "Sam", email: null }, { name: "Theo", email: "theo@exmaple.com" }])],
  });
  render(<App />);
  await openTab("Trip");
  expect(screen.queryByRole("button", { name: /email for Olivia/ })).not.toBeInTheDocument();

  fireEvent.click(await screen.findByRole("button", { name: "Add email for Sam" }));
  fill("Email for Sam", "sam@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Save email" }));
  await screen.findByText(/^sam@example\.com/);

  fireEvent.click(screen.getByRole("button", { name: "Change email for Theo" }));
  expect(screen.getByLabelText("Email for Theo")).toHaveValue("theo@exmaple.com");
  fill("Email for Theo", "theo@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Save email" }));

  await waitFor(() =>
    expect(rosterRows()).toEqual([
      "Olivia | olivia@example.com · Conductor",
      "Sam | sam@example.com · Not signed in yet",
      "Theo | theo@example.com · Not signed in yet",
    ]),
  );
  expect(sent.filter((c) => c.method === "PATCH")).toEqual([
    { method: "PATCH", url: "/api/trips/europe/travelers/t1", body: { email: "sam@example.com" } },
    { method: "PATCH", url: "/api/trips/europe/travelers/t2", body: { email: "theo@example.com" } },
  ]);
});

test("the API's reason is shown when a Traveler can't be added", async () => {
  fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }, { name: "Theo" }])] });
  render(<App />);
  await tripOpened("Europe 2027");
  await openTab("Trip");

  fill("Name", "Theodore");
  fill("Email", "theo@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Add Traveler" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("someone with that email is already on this Trip");
  expect(screen.getByLabelText("Name")).toHaveValue("Theodore");
});

test("the Conductor renames a Traveler", async () => {
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }, { name: "Theo" }])] });
  render(<App />);
  await openTab("Trip");
  fireEvent.click(await screen.findByRole("button", { name: "Rename Theo" }));

  fill("New name for Theo", "Theodore");
  fireEvent.click(screen.getByRole("button", { name: "Save name" }));

  expect(await screen.findByRole("button", { name: "Rename Theodore" })).toBeInTheDocument();
  expect(sent.find((c) => c.method === "PATCH")).toEqual({
    method: "PATCH",
    url: "/api/trips/europe/travelers/t1",
    body: { name: "Theodore" },
  });
});

test("the Conductor deactivates a Traveler once they confirm, and reactivates them without asking", async () => {
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }, { name: "Theo" }])] });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Trip");
  fireEvent.click(await screen.findByRole("button", { name: "Deactivate Theo" }));
  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm.mock.calls[0]).toEqual([
    "Deactivate Theo? They keep their Shares and can still sign in, but can't be added to new Expenses or get new Repayments. You can reactivate them later.",
  ]);

  fireEvent.click(await screen.findByRole("button", { name: "Reactivate Theo" }));

  expect(await screen.findByRole("button", { name: "Deactivate Theo" })).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledOnce(); // reactivating didn't ask
  expect(sent.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ active: false }, { active: true }]);
});

test("cancelling a deactivation keeps the Traveler active and sends nothing", async () => {
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", [{ name: "Olivia" }, { name: "Theo" }])] });
  vi.stubGlobal("confirm", vi.fn(() => false));
  render(<App />);
  await openTab("Trip");

  fireEvent.click(await screen.findByRole("button", { name: "Deactivate Theo" }));
  // Give a request, had one been started, time to go out and come back.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  expect(screen.getByRole("button", { name: "Deactivate Theo" })).toBeInTheDocument();
  expect(sent.some((c) => c.method === "PATCH")).toBe(false);
});

test("the Conductor deletes a deactivated Traveler once they confirm", async () => {
  const travelers = [{ name: "Olivia" }, { name: "Theo" }, { name: "Max", active: false }];
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", travelers)] });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Trip");
  await screen.findByRole("button", { name: "Delete Max" });
  expect(screen.queryByRole("button", { name: "Delete Theo" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete Olivia" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Delete Max" }));

  await waitFor(() => expect(screen.queryByText("Max")).not.toBeInTheDocument());
  expect(confirm.mock.calls[0]).toEqual([
    "Delete Max? They'll be gone from this Trip for good. Only someone added by mistake, with no Shares or Repayments, can be deleted.",
  ]);
  expect(sent.filter((c) => c.method === "DELETE").map((c) => c.url)).toEqual(["/api/trips/europe/travelers/t2"]);
});

test("a refused delete shows the API's reason and keeps the Traveler", async () => {
  const travelers = [{ name: "Olivia" }, { name: "Max", active: false }];
  const refuseDelete = "Remove them from: Hotel. Delete their Repayments: 50.00 USD on Mar 3, 2027.";
  fakeApi({ trips: [managed("europe", "Europe 2027", travelers)], refuseDelete });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Trip");

  fireEvent.click(await screen.findByRole("button", { name: "Delete Max" }));

  expect(await screen.findByText(refuseDelete)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete Max" })).toBeInTheDocument();
});

test("cancelling a delete keeps the Traveler and sends nothing", async () => {
  const travelers = [{ name: "Olivia" }, { name: "Max", active: false }];
  const { sent } = fakeApi({ trips: [managed("europe", "Europe 2027", travelers)] });
  vi.stubGlobal("confirm", vi.fn(() => false));
  render(<App />);
  await openTab("Trip");

  fireEvent.click(await screen.findByRole("button", { name: "Delete Max" }));
  // Give a request, had one been started, time to go out and come back.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  expect(screen.getByRole("button", { name: "Delete Max" })).toBeInTheDocument();
  expect(sent.some((c) => c.method === "DELETE")).toBe(false);
});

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
