// Home and the Dashboard overview (ADR 0008, issue 88): the first screen answers "where are we
// and what's next", with the money just below. The date rules themselves are in today.test.ts.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

const LISBON = { id: "lisbon", name: "Lisbon", arrivalDate: "2027-06-01", departureDate: "2027-06-05", groupDetails: {} };
const PORTO = {
  id: "porto",
  name: "Porto",
  arrivalDate: "2027-06-05",
  departureDate: "2027-06-15",
  groupDetails: { lodgingName: "Casa do Rio" },
};
const PLANS = [
  { id: "fado", title: "Fado night", date: "2027-06-03", time: "21:00", travel: false },
  { id: "boat", title: "Boat tour", date: "2027-06-03", time: "10:00", travel: false },
  { id: "train", title: "Train to Porto", date: "2027-06-05", time: "09:00", travel: true },
];

/** Signed in to Europe 2027 (June 1 to 15), as its Conductor or as Theo, a Traveler. Stands in for our API. */
function fakeApi({ isConductor }: { isConductor: boolean }) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ name: "Olivia" }, { name: "Theo" }],
    viewer: { isConductor },
    ...(isConductor && {
      travelers: [
        { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" },
        { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "signedIn" },
      ],
    }),
  };
  let stops = [LISBON, PORTO];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/config.json") return Response.json(CONFIG);
      const deleting = init?.method === "DELETE" && url.match(/^\/api\/trips\/europe\/stops\/(\w+)$/);
      if (deleting) {
        stops = stops.filter((s) => s.id !== deleting[1]);
        return Response.json({ deleted: deleting[1] });
      }
      if (/^\/api\/trips\/europe\/stops\/\w+\/deleting$/.test(url)) return Response.json({ personalNotes: 0 });
      if (url === "/api/me") return Response.json({ email: "someone@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === "/api/trips/europe") return Response.json(trip);
      if (url === "/api/trips/europe/stops") return Response.json({ stops });
      if (url === "/api/trips/europe/plans") return Response.json({ plans: PLANS });
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses: [], byCategory: [] });
      if (url === "/api/trips/europe/repayments") return Response.json({ repayments: [] });
      if (url === "/api/trips/europe/forwarding") return Response.json({ address: null });
      if (url === "/api/trips/europe/notes") return Response.json({ you: { id: "me", canWrite: true }, mine: null, shared: [] });
      if (url === "/api/trips/europe/checklist")
        return Response.json({ you: { id: "me", canWrite: true, canManageGroupItems: isConductor }, mine: [], shared: [], groupItems: [] });
      if (url === "/api/trips/europe/balance")
        return Response.json({ totalShares: 100_00, totalRepaid: 0, balance: 100_00, status: "Unpaid", howToPay: "", repayments: [] });
      if (url === "/api/trips/europe/dashboard")
        return Response.json({
          totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 },
          travelers: [],
        });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

/** Sets the date on the phone: a local time, as the phone's clock shows it. */
function today(year: number, month: number, day: number) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(year, month - 1, day, 10, 0));
}

/** The bottom tab bar's tabs, in order. */
async function tabNames() {
  const tabs = await screen.findByRole("navigation", { name: "Screens" });
  return within(tabs).getAllByRole("button").map((b) => b.textContent);
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a Traveler's tabs are Home, Itinerary and Expenses, opening on Home, with their Balance on Expenses", async () => {
  today(2027, 5, 20);
  fakeApi({ isConductor: false });
  render(<App />);

  expect(await tabNames()).toEqual(["Home", "Itinerary", "Expenses"]);
  const home = await screen.findByRole("region", { name: "Home" });
  expect(within(home).queryByRole("region", { name: "My Balance" })).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "My Balance", hidden: true })).not.toBeVisible();
});

test("the Conductor's tabs are Home, Itinerary, Expenses, Repayments and Trip", async () => {
  today(2027, 5, 20);
  fakeApi({ isConductor: true });
  render(<App />);

  expect(await tabNames()).toEqual(["Home", "Itinerary", "Expenses", "Repayments", "Trip"]);
});

/** The Stops listed on Home, by name, in order. */
function stopNames(home: HTMLElement) {
  const stops = within(home).getByRole("list", { name: "Stops" });
  return within(stops).getAllByRole("listitem").map((li) => within(li).getByRole("button").firstChild?.textContent);
}

test("before the Trip, Home shows the party cats, then its dates, a countdown and the Stops, then your note and Checklist", async () => {
  today(2027, 5, 20);
  fakeApi({ isConductor: false });
  render(<App />);

  const home = await screen.findByRole("region", { name: "Home" });
  const overview = await within(home).findByRole("region", { name: "Overview" });
  expect(overview).toHaveTextContent("Jun 1 – Jun 15, 2027");
  expect(overview).toHaveTextContent("12 days to go");
  expect(await within(overview).findByRole("list", { name: "Stops" })).toBeVisible();
  expect(stopNames(overview)).toEqual(["Lisbon", "Porto"]);
  expect(within(home).queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
  // The cats sit above everything; the Traveler's own note and Checklist come below.
  expect(home.firstElementChild?.tagName).toBe("IMG");
  const after = (element: HTMLElement) => overview.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING;
  expect(after(await within(home).findByRole("region", { name: "Your note" }))).toBeTruthy();
  expect(after(await within(home).findByRole("region", { name: "Your checklist" }))).toBeTruthy();
});

test("during the Trip, Home opens with Today: the current Stop and today's Plans, with the Stops below", async () => {
  today(2027, 6, 3);
  fakeApi({ isConductor: false });
  render(<App />);

  const home = await screen.findByRole("region", { name: "Home" });
  const todaySection = await within(home).findByRole("region", { name: "Today" });
  expect(todaySection).toHaveTextContent("Thu, Jun 3");
  expect(within(todaySection).getByRole("button", { name: /Lisbon/ })).toBeVisible();
  const plans = within(todaySection).getAllByRole("listitem").map((li) => li.textContent);
  expect(plans).toEqual([expect.stringContaining("Boat tour"), expect.stringContaining("Fado night")]);
  expect(within(todaySection).queryByText("Train to Porto")).not.toBeInTheDocument();
  expect(home).not.toHaveTextContent("days to go");
  expect(stopNames(home)).toEqual(["Lisbon", "Porto"]);
});

test("on a shared travel day, Today's Stop is the one being arrived at, with the Travel among today's Plans", async () => {
  today(2027, 6, 5);
  fakeApi({ isConductor: false });
  render(<App />);

  const todaySection = await screen.findByRole("region", { name: "Today" });
  expect(within(todaySection).getByRole("button", { name: /Porto/ })).toBeVisible();
  expect(todaySection).toHaveTextContent("Train to Porto");
});

test("tapping a Stop on Home opens its Stop page on the Itinerary tab", async () => {
  today(2027, 6, 3);
  fakeApi({ isConductor: false });
  render(<App />);

  const todaySection = await screen.findByRole("region", { name: "Today" });
  fireEvent.click(within(todaySection).getByRole("button", { name: /Lisbon/ }));
  const tabs = screen.getByRole("navigation", { name: "Screens" });
  expect(within(tabs).getByRole("button", { name: "Itinerary" })).toHaveAttribute("aria-current", "page");
  expect(await screen.findByRole("heading", { name: "Lisbon", level: 3 })).toBeVisible();
  expect(screen.getByRole("button", { name: "← All Stops" })).toBeVisible();

  // From the list of Stops too.
  fireEvent.click(within(tabs).getByRole("button", { name: "Home" }));
  const stops = screen.getByRole("list", { name: "Stops" });
  fireEvent.click(within(stops).getByRole("button", { name: /Porto/ }));
  expect(await screen.findByRole("heading", { name: "Porto", level: 3 })).toBeVisible();
  expect(screen.getByText("Casa do Rio")).toBeVisible();
});

test("after the Trip, Home shows its dates and Stops, with no countdown or Today", async () => {
  today(2027, 6, 16);
  fakeApi({ isConductor: false });
  render(<App />);

  const overview = await screen.findByRole("region", { name: "Overview" });
  expect(overview).toHaveTextContent("Jun 1 – Jun 15, 2027");
  expect(await within(overview).findByRole("list", { name: "Stops" })).toBeVisible();
  expect(overview).not.toHaveTextContent("to go");
  expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
});

test("the Conductor's Home is a Traveler's: the party cats, the same overview, their note and Checklist; the money is on Expenses", async () => {
  today(2027, 6, 3);
  fakeApi({ isConductor: true });
  render(<App />);

  const home = await screen.findByRole("region", { name: "Home" });
  expect(home.firstElementChild?.tagName).toBe("IMG");
  const overview = await within(home).findByRole("region", { name: "Overview" });
  expect(await within(overview).findByRole("region", { name: "Today" })).toHaveTextContent("Lisbon");
  const after = (element: HTMLElement) => overview.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING;
  expect(after(await within(home).findByRole("region", { name: "Your note" }))).toBeTruthy();
  expect(after(await within(home).findByRole("region", { name: "Your checklist" }))).toBeTruthy();
  expect(within(home).queryByRole("list", { name: "Trip totals" })).not.toBeInTheDocument();

  await openTab("Expenses");
  expect(await screen.findByRole("list", { name: "Trip totals" })).toBeVisible();
  expect(await screen.findByText("No one else is on this Trip yet.")).toBeVisible();
  // The Trip tab keeps the Conductor's admin, without the note or Checklist.
  await openTab("Trip");
  expect(await screen.findByRole("button", { name: "Edit Trip" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Your checklist" })).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Your note" })).not.toBeInTheDocument();
  await openTab("Home");

  // Its Stops open their Stop pages too.
  fireEvent.click(within(within(overview).getByRole("list", { name: "Stops" })).getByRole("button", { name: /Lisbon/ }));
  expect(await screen.findByRole("heading", { name: "Lisbon", level: 3 })).toBeVisible();
});

test("after the Conductor changes the itinerary, Home's overview shows the change", async () => {
  today(2027, 5, 20);
  fakeApi({ isConductor: true });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  const overview = await screen.findByRole("region", { name: "Overview" });
  await within(overview).findByRole("list", { name: "Stops" });

  await openTab("Itinerary");
  fireEvent.click(await screen.findByRole("button", { name: "Delete Lisbon" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Delete Lisbon" })).not.toBeInTheDocument());
  await openTab("Home");

  await waitFor(() => expect(stopNames(screen.getByRole("region", { name: "Overview" }))).toEqual(["Porto"]));
});
