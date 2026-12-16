import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

type GroupDetails = Partial<Record<"lodgingName" | "address" | "checkIn" | "checkOut" | "wifiName" | "wifiPassword" | "notes", string>>;
type Stop = { id: string; name: string; arrivalDate: string; departureDate: string; groupDetails: GroupDetails };

const TRIP = {
  id: "europe",
  name: "Europe 2027",
  startDate: "2027-06-01",
  endDate: "2027-06-15",
  currency: "USD",
  howToPay: "",
  roster: [{ name: "Olivia" }, { name: "Theo" }],
};
const CONDUCTORS_TRIP = {
  ...TRIP,
  viewer: { isConductor: true },
  travelers: [
    { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" },
    { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "signedIn" },
  ],
};
const THEOS_TRIP = { ...TRIP, viewer: { isConductor: false } };

const LISBON: Stop = {
  id: "lisbon",
  name: "Lisbon",
  arrivalDate: "2027-06-01",
  departureDate: "2027-06-05",
  groupDetails: { lodgingName: "Casa Azul", address: "Rua da Rosa 12, Lisboa", checkIn: "15:00", wifiPassword: "sardinhas2027" },
};
const PORTO: Stop = { id: "porto", name: "Porto", arrivalDate: "2027-06-10", departureDate: "2027-06-15", groupDetails: {} };

type Sent = { method: string; url: string; body: any };

/**
 * Signed in as Olivia, the Conductor (or as Theo). Stands in for our API, Stops included: it
 * keeps the Stops it's sent, in date order, and refuses any that overlap, as the real one does.
 * A request carrying X-Preview-As gets what that Traveler would get.
 */
function fakeApi({ isConductor = true, stops = [LISBON, PORTO] as Stop[] } = {}) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  let saved = [...stops];
  const sent: Sent[] = [];
  const inOrder = () => [...saved].sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
  const overlapping = (stop: Omit<Stop, "id" | "groupDetails">, id?: string) =>
    saved.find((s) => s.id !== id && stop.arrivalDate < s.departureDate && s.arrivalDate < stop.departureDate);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url === "/config.json") return Response.json(CONFIG);
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, url, body });
      const asConductor = isConductor && new Headers(init.headers).get("x-preview-as") === null;
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [TRIP] });
      if (url === "/api/trips/europe") return Response.json(asConductor ? CONDUCTORS_TRIP : THEOS_TRIP);
      if (url === "/api/trips/europe/stops" && method === "GET") return Response.json({ stops: inOrder() });
      if (url === "/api/trips/europe/stops" && method === "POST") {
        const clash = overlapping(body);
        if (clash) return Response.json({ error: `This overlaps ${clash.name} (${clash.arrivalDate} to ${clash.departureDate})` }, { status: 400 });
        const stop = { id: `stop-${saved.length + 1}`, ...body, groupDetails: {} };
        saved.push(stop);
        return Response.json(stop, { status: 201 });
      }
      const details = url.match(/^\/api\/trips\/europe\/stops\/([^/]+)\/group-details$/);
      if (details && method === "PUT") {
        if (!asConductor) return Response.json({ error: "forbidden" }, { status: 403 });
        const filled = Object.fromEntries(Object.entries(body as GroupDetails).filter(([, value]) => value));
        saved = saved.map((s) => (s.id === details[1] ? { ...s, groupDetails: filled } : s));
        return Response.json(saved.find((s) => s.id === details[1]));
      }
      const one = url.match(/^\/api\/trips\/europe\/stops\/([^/]+)$/);
      if (one && method === "PUT") {
        const stop = { id: one[1], ...body, groupDetails: saved.find((s) => s.id === one[1])!.groupDetails };
        saved = saved.map((s) => (s.id === one[1] ? stop : s));
        return Response.json(stop);
      }
      if (one && method === "DELETE") {
        saved = saved.filter((s) => s.id !== one[1]);
        return Response.json({ deleted: one[1] });
      }
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses: [], byCategory: [] });
      if (url === "/api/trips/europe/repayments") return Response.json({ repayments: [] });
      if (url === "/api/trips/europe/dashboard") return Response.json({ totals: {}, travelers: [] });
      if (url === "/api/trips/europe/balance") return Response.json({ totalShares: 0, totalRepaid: 0, balance: 0, status: null, howToPay: "", repayments: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return sent;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

/** The Stops on the Itinerary tab, each as its text. */
async function stopsShown(): Promise<string[]> {
  const list = await screen.findByRole("list", { name: "Stops" });
  return within(list).getAllByRole("listitem").map((item) => item.textContent ?? "");
}

test("a Traveler sees every Stop in date order, with no way to change them", async () => {
  fakeApi({ isConductor: false, stops: [PORTO, LISBON] });
  render(<App />);
  await openTab("Itinerary");

  const stops = await stopsShown();
  expect(stops).toHaveLength(2);
  expect(stops[0]).toContain("Lisbon");
  expect(stops[0]).toContain("Jun 1 – Jun 5, 2027");
  expect(stops[1]).toContain("Porto");
  expect(screen.queryByRole("button", { name: /add a stop/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /edit/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
});

/** Fills in the open Stop form (titled formName) and saves it. */
async function fillStop(formName: string, name: string, arrival: string, departure: string) {
  const form = await screen.findByRole("form", { name: formName });
  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: name } });
  fireEvent.change(within(form).getByLabelText("Arrival"), { target: { value: arrival } });
  fireEvent.change(within(form).getByLabelText("Departure"), { target: { value: departure } });
  fireEvent.click(within(form).getByRole("button", { name: "Save Stop" }));
}

test("the Conductor adds a Stop, and it takes its place in date order", async () => {
  const sent = fakeApi();
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(await screen.findByRole("button", { name: "Add a Stop" }));
  await fillStop("New Stop", "Sintra", "2027-06-05", "2027-06-10");

  await waitFor(async () => expect((await stopsShown()).map((s) => s.split("Jun")[0])).toEqual(["Lisbon", "Sintra", "Porto"]));
  expect(sent).toContainEqual({
    method: "POST",
    url: "/api/trips/europe/stops",
    body: { name: "Sintra", arrivalDate: "2027-06-05", departureDate: "2027-06-10" },
  });
});

test("a Stop the API refuses shows its reason, and the form stays open to fix it", async () => {
  fakeApi();
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(await screen.findByRole("button", { name: "Add a Stop" }));
  await fillStop("New Stop", "Sintra", "2027-06-04", "2027-06-10");

  expect(await screen.findByRole("alert")).toHaveTextContent("This overlaps Lisbon (2027-06-01 to 2027-06-05)");
  expect(screen.getByRole("form", { name: "New Stop" })).toBeInTheDocument();
});

test("the Conductor edits a Stop", async () => {
  const sent = fakeApi();
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(await screen.findByRole("button", { name: "Edit Lisbon" }));
  const form = await screen.findByRole("form", { name: "Edit Stop" });
  expect(within(form).getByLabelText("Name")).toHaveValue("Lisbon");
  expect(within(form).getByLabelText("Arrival")).toHaveValue("2027-06-01");
  await fillStop("Edit Stop", "Lisboa", "2027-06-02", "2027-06-06");

  await waitFor(async () => expect((await stopsShown())[0]).toContain("Lisboa"));
  expect(sent).toContainEqual({
    method: "PUT",
    url: "/api/trips/europe/stops/lisbon",
    body: { name: "Lisboa", arrivalDate: "2027-06-02", departureDate: "2027-06-06" },
  });
});

test("the Conductor deletes a Stop, once confirmed", async () => {
  const sent = fakeApi();
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(await screen.findByRole("button", { name: "Delete Lisbon" }));

  expect(confirm).toHaveBeenCalledWith("Delete the Stop Lisbon?");
  await waitFor(async () => expect(await stopsShown()).toHaveLength(1));
  expect((await stopsShown())[0]).toContain("Porto");
  expect(sent).toContainEqual({ method: "DELETE", url: "/api/trips/europe/stops/lisbon", body: undefined });
});

test("previewing as a Traveler shows the Itinerary tab as they see it: every Stop, no controls", async () => {
  fakeApi();
  render(<App />);
  await openTab("Trip");
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  await screen.findByRole("region", { name: "Preview" });

  await openTab("Itinerary");

  expect(await stopsShown()).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Add a Stop" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit Lisbon" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Delete Lisbon" })).not.toBeInTheDocument();
});

/** Taps a Stop on the Itinerary tab to open its Stop page, and returns the page. */
async function openStop(name: string): Promise<HTMLElement> {
  // The Stop's button reads as its name, then its dates.
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }));
  return screen.findByRole("region", { name });
}

test("a Traveler taps a Stop and sees only the Group Details that are filled in", async () => {
  fakeApi({ isConductor: false });
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Lisbon");

  expect(page).toHaveTextContent("Jun 1 – Jun 5, 2027");
  expect(page).toHaveTextContent("Casa Azul");
  expect(page).toHaveTextContent(/Check-in\s*3:00\sPM/);
  expect(page).toHaveTextContent("sardinhas2027");
  expect(page).not.toHaveTextContent("Check-out");
  expect(page).not.toHaveTextContent("Wi-Fi name");
  expect(page).not.toHaveTextContent("Group notes");
  const map = within(page).getByRole("link", { name: /Rua da Rosa 12, Lisboa/ });
  expect(map).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=Rua%20da%20Rosa%2012%2C%20Lisboa");
  expect(map).toHaveAttribute("target", "_blank");
  expect(within(page).queryByRole("button", { name: "Edit Group Details" })).not.toBeInTheDocument();
});

test("a Stop with no Group Details shows a short empty state with the greyed-out cat", async () => {
  fakeApi({ isConductor: false });
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Porto");

  expect(page).toHaveTextContent("No Group Details yet.");
  expect(within(page).queryByRole("term")).not.toBeInTheDocument();
});

test("the Wi-Fi password copies with a tap", async () => {
  fakeApi({ isConductor: false });
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Lisbon");
  fireEvent.click(within(page).getByRole("button", { name: "Copy" }));

  expect(await within(page).findByRole("status")).toHaveTextContent("Copied.");
  expect(writeText).toHaveBeenCalledWith("sardinhas2027");
});

test("the Conductor edits a Stop's Group Details, and the Stop page shows them", async () => {
  const sent = fakeApi();
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Lisbon");
  fireEvent.click(within(page).getByRole("button", { name: "Edit Group Details" }));
  const form = await within(page).findByRole("form", { name: "Edit Group Details" });
  expect(within(form).getByLabelText("Lodging name")).toHaveValue("Casa Azul");
  expect(within(form).getByLabelText("Check-in")).toHaveValue("15:00");
  fireEvent.change(within(form).getByLabelText("Check-out"), { target: { value: "11:00" } });
  fireEvent.change(within(form).getByLabelText("Wi-Fi password"), { target: { value: "" } });
  fireEvent.change(within(form).getByLabelText("Group notes"), { target: { value: "Door code 4821" } });
  fireEvent.click(within(form).getByRole("button", { name: "Save Group Details" }));

  await waitFor(() => expect(within(page).queryByRole("form")).not.toBeInTheDocument());
  expect(sent).toContainEqual({
    method: "PUT",
    url: "/api/trips/europe/stops/lisbon/group-details",
    body: {
      lodgingName: "Casa Azul",
      address: "Rua da Rosa 12, Lisboa",
      checkIn: "15:00",
      checkOut: "11:00",
      wifiName: "",
      wifiPassword: "",
      notes: "Door code 4821",
    },
  });
  expect(page).toHaveTextContent(/Check-out\s*11:00\sAM/);
  expect(page).toHaveTextContent("Door code 4821");
  expect(page).not.toHaveTextContent("Wi-Fi password");
});

test("back from a Stop page shows the list again, with any Group Details just saved kept", async () => {
  fakeApi();
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Porto");
  fireEvent.click(within(page).getByRole("button", { name: "Edit Group Details" }));
  fireEvent.change(await within(page).findByLabelText("Lodging name"), { target: { value: "Hotel Ribeira" } });
  fireEvent.click(within(page).getByRole("button", { name: "Save Group Details" }));
  await within(page).findByText("Hotel Ribeira");
  fireEvent.click(within(page).getByRole("button", { name: "← All Stops" }));

  expect(await stopsShown()).toHaveLength(2);
  expect(await openStop("Porto")).toHaveTextContent("Hotel Ribeira");
});

test("previewing as a Traveler, a Stop page has no way to edit its Group Details", async () => {
  fakeApi();
  render(<App />);
  await openTab("Trip");
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  await screen.findByRole("region", { name: "Preview" });
  await openTab("Itinerary");

  const page = await openStop("Lisbon");

  expect(page).toHaveTextContent("Casa Azul");
  expect(within(page).queryByRole("button", { name: "Edit Group Details" })).not.toBeInTheDocument();
});
