import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

type Traveler = { id: string; name: string; email: string; isConductor: boolean; active: boolean };
type Repayment = {
  id: string;
  travelerId: string;
  name: string;
  amount: number;
  date: string;
  method: string;
  note: string;
  lastUpdated: string;
};

const OLIVIA = { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true };
const MAX = { id: "max", name: "Max", email: "max@example.com", isConductor: false, active: true };
const THEO = { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true };

function repayment(overrides: Partial<Repayment> = {}): Repayment {
  return {
    id: "r1",
    travelerId: "theo",
    name: "Theo",
    amount: 1330_00,
    date: "2027-02-01",
    method: "Venmo",
    note: "",
    lastUpdated: "2027-02-01T12:00:00+00:00",
    ...overrides,
  };
}

/** Signed in as the Conductor of one Trip. Stands in for our API, Repayments included. */
function fakeApi({ travelers = [OLIVIA, MAX, THEO] as Traveler[], repayments = [] as Repayment[] } = {}) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "",
    roster: travelers.filter((t) => t.active).map((t) => ({ name: t.name })),
    viewer: { isConductor: true },
    travelers,
  };
  const named = (id: string) => travelers.find((t) => t.id === id)!.name;
  const path = "/api/trips/europe/repayments";

  const sent: { method: string; url: string; body: any }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      if (url === "/config.json") return Response.json(CONFIG);
      sent.push({ method, url, body });
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor: true });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === "/api/trips/europe") return Response.json(trip);
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses: [] });
      if (url === "/api/trips/europe/dashboard") {
        const received = repayments.reduce((sum, r) => sum + r.amount, 0);
        return Response.json({ totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received, outstanding: 0 }, travelers: [] });
      }
      if (url === path && method === "GET") return Response.json({ repayments });
      if (url === path && method === "POST") {
        if (body.amount <= 0) return Response.json({ error: "amount must be a positive whole number of cents" }, { status: 400 });
        const added = { ...body, id: `r${repayments.length + 1}`, name: named(body.travelerId), lastUpdated: "2027-02-11T09:00:00+00:00" };
        repayments.unshift(added);
        return Response.json(added, { status: 201 });
      }
      const existing = repayments.findIndex((r) => url === `${path}/${r.id}`);
      if (existing >= 0 && method === "PUT") {
        repayments[existing] = { ...body, id: repayments[existing].id, name: named(body.travelerId), lastUpdated: "2027-02-12T09:00:00+00:00" };
        return Response.json(repayments[existing]);
      }
      if (existing >= 0 && method === "DELETE") {
        const [deleted] = repayments.splice(existing, 1);
        return Response.json({ deleted: deleted.id });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { sent };
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Each listed Repayment's visible text, one string per Repayment. */
function listed() {
  return within(screen.getByRole("list", { name: "Repayments" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

test("the Conductor records a Repayment from a Traveler", async () => {
  const { sent } = fakeApi();
  render(<App />);
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Record a Repayment" }));
  fill("From", "theo");
  fill("Amount", "1,330.5");
  fill("Date paid", "2027-02-10");
  fill("Method", "Zelle");
  fill("Note", "Hotel, first half");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));

  await waitFor(() => expect(listed()).toHaveLength(1));
  expect(sent.find((r) => r.method === "POST")?.body).toEqual({
    travelerId: "theo",
    amount: 1330_50,
    date: "2027-02-10",
    method: "Zelle",
    note: "Hotel, first half",
  });
  const [row] = listed();
  expect(row).toContain("Theo");
  expect(row).toContain("1,330.50");
  expect(row).toContain("Zelle");
  expect(row).toContain("Hotel, first half");
});

test("a new Repayment can come from any active Traveler but the Conductor", async () => {
  fakeApi({ travelers: [OLIVIA, MAX, { ...THEO, active: false }] });
  render(<App />);
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Record a Repayment" }));

  const options = within(screen.getByLabelText("From")).getAllByRole("option").map((o) => o.textContent);
  expect(options).toEqual(["Choose a Traveler", "Max"]);
});

test("a deactivated Traveler's existing Repayment can still be edited", async () => {
  fakeApi({ travelers: [OLIVIA, MAX, { ...THEO, active: false }], repayments: [repayment()] });
  render(<App />);
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Edit Theo's Repayment of 1,330.00" }));

  const options = within(screen.getByLabelText("From")).getAllByRole("option").map((o) => o.textContent);
  expect(options).toEqual(["Choose a Traveler", "Max", "Theo (deactivated)"]);
  expect(screen.getByLabelText("From")).toHaveValue("theo");
});

test("the Conductor fixes a mistyped amount", async () => {
  const { sent } = fakeApi({ repayments: [repayment()] });
  render(<App />);
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Edit Theo's Repayment of 1,330.00" }));
  expect(screen.getByLabelText("From")).toHaveValue("theo");
  expect(screen.getByLabelText("Amount")).toHaveValue("1,330.00");
  fill("Amount", "133");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));

  await waitFor(() => expect(listed()[0]).toContain("133.00"));
  expect(listed()[0]).not.toContain("1,330.00");
  expect(sent.find((r) => r.method === "PUT")).toMatchObject({
    url: "/api/trips/europe/repayments/r1",
    body: { travelerId: "theo", amount: 133_00, date: "2027-02-01", method: "Venmo", note: "" },
  });
});

test("the Conductor deletes a Repayment after confirming", async () => {
  fakeApi({ repayments: [repayment({ id: "r2", amount: 20_00 }), repayment({ id: "r1", amount: 10_00, name: "Max", travelerId: "max" })] });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<App />);
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Delete Theo's Repayment of 20.00" }));

  await waitFor(() => expect(listed()).toHaveLength(1));
  expect(listed()[0]).toContain("Max");
});

test("an amount that isn't one is caught before sending, and the API's reason is shown", async () => {
  const { sent } = fakeApi();
  render(<App />);
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Record a Repayment" }));
  fill("From", "theo");
  fill("Amount", "twelve");
  fill("Date paid", "2027-02-10");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Amount must be an amount like 12.50");
  expect(sent.some((r) => r.method === "POST")).toBe(false);

  fill("Amount", "0");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));
  expect(await screen.findByText("amount must be a positive whole number of cents")).toBeInTheDocument();
});

test("the Dashboard shows a Repayment as soon as it's recorded", async () => {
  fakeApi();
  render(<App />);
  // The Dashboard tab loads first, before the Repayment.
  const totals = await screen.findByRole("list", { name: "Trip totals" });
  expect(within(totals).getByText("Received").parentElement).toHaveTextContent("0.00");
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Record a Repayment" }));
  fill("From", "theo");
  fill("Amount", "50");
  fill("Date paid", "2027-02-10");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));
  await waitFor(() => expect(listed()).toHaveLength(1));
  await openTab("Dashboard");

  const updated = await screen.findByRole("list", { name: "Trip totals" });
  expect(within(updated).getByText("Received").parentElement).toHaveTextContent("50.00");
});
