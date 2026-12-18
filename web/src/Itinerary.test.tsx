import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

type GroupDetails = Partial<Record<"lodgingName" | "address" | "checkIn" | "checkOut" | "wifiName" | "wifiPassword" | "notes", string>>;
type LinkedPrice = { id: string; description: string; total: number; myShare?: number };
type Stop = { id: string; name: string; arrivalDate: string; departureDate: string; groupDetails: GroupDetails; expense?: LinkedPrice };
type Plan = { id: string; title: string; date: string; time?: string; place?: string; note?: string; travel: boolean; expense?: LinkedPrice };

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
const SINTRA: Stop = { id: "sintra", name: "Sintra", arrivalDate: "2027-06-05", departureDate: "2027-06-10", groupDetails: {} };

const BOAT_TOUR: Plan = { id: "boat", title: "Boat tour", date: "2027-06-03", time: "10:30", place: "Cais do Sodré", note: "Bring a jacket", travel: false };
const TRAIN: Plan = { id: "train", title: "Train to Sintra", date: "2027-06-05", time: "09:00", travel: true };

type Sent = { method: string; url: string; body: any };

/** The Personal Notes on one Stop or Plan as the API answers them (ADR 0009). */
/** A Personal Note on a Stop's or Plan's Notes timeline, as the API sends it. */
type Note = { id: string; authorId: string; authorName: string; text: string; shared: boolean; writtenAt: string | null; canEdit: boolean; canDelete: boolean };

/**
 * Signed in as Olivia, the Conductor (or as Theo). Stands in for our API, Stops and Plans included:
 * it keeps the Stops it's sent, in date order, and refuses any that overlap, as the real one does.
 * It keeps Plans as sent, and refuses a Plan from anyone but the Conductor.
 * A request carrying X-Preview-As gets what that Traveler would get. It keeps each Stop's and Plan's
 * Personal Notes (notes, by Stop or Plan ID), and tells the Conductor how many deleting one takes
 * with it (notesOnDelete).
 */
function fakeApi({
  isConductor = true,
  stops = [LISBON, PORTO] as Stop[],
  plans = [] as Plan[],
  notes = {} as Record<string, Note[]>,
  notesOnDelete = {} as Record<string, number>,
} = {}) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  let saved = [...stops];
  let savedPlans = [...plans];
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
      if (url === "/api/trips/europe/plans" && method === "GET") return Response.json({ plans: savedPlans });
      const plan = url.match(/^\/api\/trips\/europe\/plans(?:\/([^/]+))?$/);
      if (plan && method !== "GET" && !asConductor) return Response.json({ error: "forbidden" }, { status: 403 });
      if (plan && method === "POST") {
        const added = { id: `plan-${savedPlans.length + 1}`, ...body };
        savedPlans.push(added);
        return Response.json(added, { status: 201 });
      }
      if (plan?.[1] && method === "PUT") {
        const edited = { id: plan[1], ...body };
        savedPlans = savedPlans.map((p) => (p.id === plan[1] ? edited : p));
        return Response.json(edited);
      }
      if (plan?.[1] && method === "DELETE") {
        savedPlans = savedPlans.filter((p) => p.id !== plan[1]);
        return Response.json({ deleted: plan[1] });
      }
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
      const stopNotes = url.match(/^\/api\/trips\/europe\/(?:stops|plans)\/([^/]+)\/notes(?:\/([^/]+))?$/);
      if (stopNotes && method === "GET") {
        return Response.json({ you: { id: isConductor ? "olivia" : "theo", canWrite: asConductor || !isConductor }, notes: notes[stopNotes[1]] ?? [] });
      }
      if (stopNotes && !stopNotes[2] && method === "POST") {
        const { text, shared } = body as { text: string; shared: boolean };
        const note: Note = { id: "new", authorId: "theo", authorName: "Theo", text, shared, writtenAt: "2027-06-02T09:00:00Z", canEdit: true, canDelete: true };
        notes[stopNotes[1]] = [...(notes[stopNotes[1]] ?? []), note];
        return Response.json(note, { status: 201 });
      }
      const deleting = url.match(/^\/api\/trips\/europe\/(?:stops|plans)\/([^/]+)\/deleting$/);
      if (deleting) {
        if (!asConductor) return Response.json({ error: "only the Conductor can do that" }, { status: 403 });
        return Response.json({ personalNotes: notesOnDelete[deleting[1]] ?? 0 });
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

/** The Stops on the Itinerary tab, each as its card's text. */
async function stopsShown(): Promise<string[]> {
  const list = await screen.findByRole("list", { name: "Itinerary" });
  return within(list).getAllByRole("article").map((card) => card.textContent ?? "");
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

  // With no Personal Notes on it, the warning is the plain question.
  await waitFor(() => expect(confirm).toHaveBeenCalledWith("Delete the Stop Lisbon?"));
  await waitFor(async () => expect(await stopsShown()).toHaveLength(1));
  expect((await stopsShown())[0]).toContain("Porto");
  expect(sent).toContainEqual({ method: "DELETE", url: "/api/trips/europe/stops/lisbon", body: undefined });
});

test.each([
  [5, "Delete the Stop Lisbon?\n\nDeleting Lisbon also deletes 5 Personal Notes."],
  [1, "Delete the Stop Lisbon?\n\nDeleting Lisbon also deletes 1 Personal Note."],
])("before deleting a Stop with %i Personal Note(s), the Conductor is told how many go with it", async (count, warning) => {
  const sent = fakeApi({ notesOnDelete: { lisbon: count } });
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(await screen.findByRole("button", { name: "Delete Lisbon" }));

  await waitFor(() => expect(confirm).toHaveBeenCalledWith(warning));
  expect(sent.filter((r) => r.method === "DELETE")).toEqual([]);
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

const THEOS_ROOM: Note = { id: "a", authorId: "theo", authorName: "Theo", text: "My room is 4B", shared: false, writtenAt: "2027-06-01T09:00:00Z", canEdit: true, canDelete: true };
const MAXS_MEETING: Note = { id: "b", authorId: "max", authorName: "Max", text: "Meet in the lobby at 8", shared: true, writtenAt: "2027-06-01T10:00:00Z", canEdit: false, canDelete: false };

test("below its Group Details, a Stop page shows the Notes timeline on it", async () => {
  fakeApi({ isConductor: false, notes: { lisbon: [THEOS_ROOM, MAXS_MEETING] } });
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Lisbon");

  const timeline = await within(page).findByRole("region", { name: "Notes" });
  expect(within(timeline).getAllByRole("article").map((n) => n.textContent)).toEqual([
    expect.stringContaining("My room is 4B"),
    expect.stringContaining("Meet in the lobby at 8"),
  ]);
  expect(within(timeline).getAllByRole("article")[0]).toHaveTextContent("Private, only you");
  expect(within(timeline).getAllByRole("article")[1]).toHaveTextContent("Max");
  const groupDetails = within(page).getByText("Casa Azul");
  expect(groupDetails.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("a Traveler adds a Personal Note on a Stop, and it's saved on that Stop", async () => {
  const sent = fakeApi({ isConductor: false });
  render(<App />);
  await openTab("Itinerary");
  const page = await openStop("Lisbon");

  fireEvent.change(await within(page).findByRole("textbox", { name: "Add a note" }), { target: { value: "Room 4B" } });
  fireEvent.click(within(page).getByRole("button", { name: "Add" }));

  expect(await within(page).findByText("Room 4B")).toBeInTheDocument();
  expect(sent).toContainEqual({ method: "POST", url: "/api/trips/europe/stops/lisbon/notes", body: { text: "Room 4B", shared: false } });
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

/** A Stop's card on the Itinerary tab: its name, dates and Plans. */
async function stopCard(name: string): Promise<HTMLElement> {
  return screen.findByRole("article", { name });
}

test("a Traveler sees each Plan under its Stop, and Travel between the two Stops, with no way to change them", async () => {
  fakeApi({ isConductor: false, stops: [LISBON, SINTRA], plans: [TRAIN, BOAT_TOUR] });
  render(<App />);
  await openTab("Itinerary");

  const lisbon = await stopCard("Lisbon");
  expect(lisbon).toHaveTextContent(/Thu, Jun 3\s*10:30 AM\s*Boat tour/);
  expect(lisbon).toHaveTextContent("Bring a jacket");
  const place = within(lisbon).getByRole("link", { name: "Cais do Sodré" });
  expect(place).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=Cais%20do%20Sodr%C3%A9");
  expect(lisbon).not.toHaveTextContent("Train to Sintra");
  expect(await stopCard("Sintra")).not.toHaveTextContent("Train to Sintra");
  expect(screen.getByRole("list", { name: "Itinerary" })).toHaveTextContent(/Lisbon.*Boat tour.*Sat, Jun 5\s*9:00 AM.*Train to Sintra›?\s*Sintra/);
  expect(screen.queryByRole("button", { name: /add a plan/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /edit|delete/i })).not.toBeInTheDocument();
});

/** Fills in the open Plan form (titled formName) and saves it. Leaves out any field not given. */
async function fillPlan(formName: string, fields: { title?: string; date?: string; time?: string; place?: string; note?: string; travel?: boolean }) {
  const form = await screen.findByRole("form", { name: formName });
  const labels = { title: "Title", date: "Date", time: "Time", place: "Place", note: "Note for the group" } as const;
  for (const [field, label] of Object.entries(labels)) {
    const value = fields[field as keyof typeof labels];
    if (value !== undefined) fireEvent.change(within(form).getByLabelText(label), { target: { value } });
  }
  if (fields.travel !== undefined && (within(form).getByLabelText(/Travel/) as HTMLInputElement).checked !== fields.travel) {
    fireEvent.click(within(form).getByLabelText(/Travel/));
  }
  fireEvent.click(within(form).getByRole("button", { name: "Save Plan" }));
}

test("the Conductor adds a Plan, and it shows under the Stop its date falls in", async () => {
  const sent = fakeApi();
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(await screen.findByRole("button", { name: "Add a Plan" }));
  await fillPlan("New Plan", { title: "Port tasting", date: "2027-06-12", time: "17:00", place: "Graham's Lodge", note: "Wear good shoes", travel: false });

  expect(await stopCard("Porto")).toHaveTextContent(/Sat, Jun 12\s*5:00 PM\s*Port tasting/);
  expect(sent).toContainEqual({
    method: "POST",
    url: "/api/trips/europe/plans",
    body: { title: "Port tasting", date: "2027-06-12", time: "17:00", place: "Graham's Lodge", note: "Wear good shoes", travel: false },
  });
});

test("the Conductor edits a Plan, and moving its date moves it to another Stop", async () => {
  const sent = fakeApi({ plans: [BOAT_TOUR] });
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(within(await stopCard("Lisbon")).getByRole("button", { name: "Edit Boat tour" }));
  const form = await screen.findByRole("form", { name: "Edit Plan" });
  expect(within(form).getByLabelText("Title")).toHaveValue("Boat tour");
  expect(within(form).getByLabelText("Time")).toHaveValue("10:30");
  await fillPlan("Edit Plan", { date: "2027-06-11", time: "", note: "" });

  expect(await stopCard("Porto")).toHaveTextContent("Boat tour");
  expect(await stopCard("Lisbon")).not.toHaveTextContent("Boat tour");
  expect(sent).toContainEqual({
    method: "PUT",
    url: "/api/trips/europe/plans/boat",
    body: { title: "Boat tour", date: "2027-06-11", time: "", place: "Cais do Sodré", note: "", travel: false },
  });
});

test("the Conductor deletes a Plan, once confirmed", async () => {
  const sent = fakeApi({ plans: [BOAT_TOUR] });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(within(await stopCard("Lisbon")).getByRole("button", { name: "Delete Boat tour" }));

  await waitFor(async () => expect(await stopCard("Lisbon")).not.toHaveTextContent("Boat tour"));
  expect(window.confirm).toHaveBeenCalledWith("Delete the Plan Boat tour?");
  expect(sent).toContainEqual({ method: "DELETE", url: "/api/trips/europe/plans/boat", body: undefined });
});

test("tapping a Plan opens it in place with its Notes timeline, and tapping again closes it", async () => {
  fakeApi({
    isConductor: false,
    plans: [BOAT_TOUR],
    notes: { boat: [{ ...THEOS_ROOM, text: "Booking ref ABC123" }, { ...MAXS_MEETING, text: "Seats 4A and 4B" }] },
  });
  render(<App />);
  await openTab("Itinerary");
  const lisbon = await stopCard("Lisbon");
  const row = within(lisbon).getByRole("button", { name: "10:30 AM Boat tour" });
  expect(row).toHaveAttribute("aria-expanded", "false");
  expect(within(lisbon).queryByRole("region", { name: "Notes" })).not.toBeInTheDocument();

  fireEvent.click(row);

  expect(row).toHaveAttribute("aria-expanded", "true");
  const timeline = await within(lisbon).findByRole("region", { name: "Notes" });
  const [mine, maxs] = within(timeline).getAllByRole("article");
  expect(mine).toHaveTextContent("Booking ref ABC123");
  expect(mine).toHaveTextContent("Private, only you");
  expect(maxs).toHaveTextContent("Max");
  expect(maxs).toHaveTextContent("Seats 4A and 4B");
  expect(lisbon).toHaveTextContent("Bring a jacket");

  fireEvent.click(row);

  expect(row).toHaveAttribute("aria-expanded", "false");
  expect(within(lisbon).queryByRole("region", { name: "Notes" })).not.toBeInTheDocument();
});

test.each([
  [3, "Delete the Plan Boat tour?\n\nDeleting Boat tour also deletes 3 Personal Notes."],
  [1, "Delete the Plan Boat tour?\n\nDeleting Boat tour also deletes 1 Personal Note."],
])("before deleting a Plan with %i Personal Note(s), the Conductor is told how many go with it", async (count, warning) => {
  const sent = fakeApi({ plans: [BOAT_TOUR], notesOnDelete: { boat: count } });
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Itinerary");

  fireEvent.click(within(await stopCard("Lisbon")).getByRole("button", { name: "Delete Boat tour" }));

  await waitFor(() => expect(confirm).toHaveBeenCalledWith(warning));
  expect(sent.filter((r) => r.method === "DELETE")).toEqual([]);
  // The Delete button sits outside the row's toggle, so it doesn't open the Plan.
  expect(within(await stopCard("Lisbon")).getByRole("button", { name: "10:30 AM Boat tour" })).toHaveAttribute("aria-expanded", "false");
});

test("a Stop page lists its Plans by day, with Travel on a shared travel day at the bottom of the Stop being left", async () => {
  const dinner: Plan = { id: "dinner", title: "Dinner in Sintra", date: "2027-06-05", time: "20:00", travel: false };
  fakeApi({ isConductor: false, stops: [LISBON, SINTRA], plans: [TRAIN, dinner, BOAT_TOUR] });
  render(<App />);
  await openTab("Itinerary");

  const lisbon = await openStop("Lisbon");
  expect(within(lisbon).getByRole("region", { name: "Plans" })).toHaveTextContent(
    /Thu, Jun 3\s*10:30 AM\s*Boat tour.*Sat, Jun 5\s*9:00 AM.*Train to Sintra$/,
  );
  expect(lisbon).not.toHaveTextContent("Dinner in Sintra");
  fireEvent.click(within(lisbon).getByRole("button", { name: "← All Stops" }));

  const sintra = await openStop("Sintra");
  expect(sintra).toHaveTextContent(/Sat, Jun 5\s*8:00 PM\s*Dinner in Sintra/);
  expect(sintra).not.toHaveTextContent("Train to Sintra");
});

test("a linked Expense's total and the viewer's own Share show on its Stop page and its Plan", async () => {
  const lisbon = { ...LISBON, expense: { id: "apartment", description: "Lisbon apartment", total: 900_00, myShare: 300_00 } };
  const tour = { ...BOAT_TOUR, expense: { id: "tour", description: "Boat tour", total: 120_00, myShare: 60_00 } };
  fakeApi({ isConductor: false, stops: [lisbon, PORTO], plans: [tour] });
  render(<App />);
  await openTab("Itinerary");

  expect(await stopCard("Lisbon")).toHaveTextContent(/Boat tour.*Total 120\.00 · Your Share 60\.00/);
  const page = await openStop("Lisbon");
  expect(within(page).getByRole("region", { name: "Cost" })).toHaveTextContent(/Lisbon apartment\s*Total 900\.00 · Your Share 300\.00/);
  expect(within(page).getByRole("region", { name: "Plans" })).toHaveTextContent("Total 120.00 · Your Share 60.00");
});

test("a Stop page goes Lodging, then Cost, then Plans, with the notes at the bottom", async () => {
  const lisbon = { ...LISBON, expense: { id: "apartment", description: "Lisbon apartment", total: 900_00, myShare: 300_00 } };
  fakeApi({ isConductor: false, stops: [lisbon, PORTO] });
  render(<App />);
  await openTab("Itinerary");

  const page = await openStop("Lisbon");
  const order = [
    within(page).getByText("Casa Azul"),
    within(page).getByRole("region", { name: "Cost" }),
    within(page).getByRole("region", { name: "Plans" }),
    await within(page).findByRole("region", { name: "Notes" }),
  ];
  for (let i = 1; i < order.length; i++) {
    expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
});

test("with no Share in it, a Stop or Plan shows no price: the API sends none, and the Conductor with no Share sees just the total", async () => {
  const tour = { ...BOAT_TOUR, expense: { id: "tour", description: "Boat tour", total: 120_00 } };
  fakeApi({ stops: [LISBON, PORTO], plans: [tour] });
  render(<App />);
  await openTab("Itinerary");

  const lisbon = await stopCard("Lisbon");
  expect(lisbon).toHaveTextContent("Total 120.00");
  expect(lisbon).not.toHaveTextContent("Your Share");
  const page = await openStop("Lisbon");
  expect(within(page).queryByRole("region", { name: "Cost" })).not.toBeInTheDocument();
});
