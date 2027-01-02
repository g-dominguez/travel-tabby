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
const UMA = { id: "uma", name: "Uma", email: "uma@example.com", isConductor: false, active: true };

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
/** What went the other way, by Traveler: the Conductor's Shares in what they paid, and what the Conductor sent them. */
type OtherWay = Record<string, { conductorShares: number; conductorRepaid: number }>;

function fakeApi({ travelers = [OLIVIA, MAX, THEO] as Traveler[], repayments = [] as Repayment[], otherWay = {} as OtherWay } = {}) {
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
        // Everyone but the Conductor owes 100.00 in Shares.
        const received = repayments.reduce((sum, r) => sum + r.amount, 0);
        const rows = travelers
          .filter((t) => !t.isConductor)
          .map((t) => {
            const repaid = repayments.filter((r) => r.travelerId === t.id).reduce((sum, r) => sum + r.amount, 0);
            const { conductorShares, conductorRepaid } = otherWay[t.id] ?? { conductorShares: 0, conductorRepaid: 0 };
            const balance = 100_00 - repaid - conductorShares + conductorRepaid;
            return { travelerId: t.id, name: t.name, active: t.active, signIn: "signedIn", shares: 100_00, repaid, conductorShares, conductorRepaid, balance };
          });
        return Response.json({ totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received, outstanding: 0 }, travelers: rows });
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

/** Each listed Repayment's visible text, one string per Repayment, across the Traveler groups. */
function listed() {
  return within(screen.getByRole("region", { name: "Repayments" }))
    .queryAllByRole("listitem")
    .map((li) => li.textContent);
}

/** The Traveler chips' names, and the one that's on. */
function chips() {
  const group = screen.getByRole("group", { name: "Traveler" });
  const buttons = within(group).getAllByRole("button");
  return { names: buttons.map((b) => b.textContent), on: buttons.find((b) => b.getAttribute("aria-pressed") === "true")?.textContent };
}

function chip(name: string) {
  fireEvent.click(within(screen.getByRole("group", { name: "Traveler" })).getByRole("button", { name }));
}

/** Each Traveler group's heading text, in order. */
function headings() {
  return within(screen.getByRole("region", { name: "Repayments" }))
    .getAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);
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
  // The Dashboard, on the Expenses tab, loads first, before the Repayment.
  await openTab("Expenses");
  const totals = await screen.findByRole("list", { name: "Trip totals" });
  expect(within(totals).getByText("Received").parentElement).toHaveTextContent("0.00");
  await openTab("Repayments");

  fireEvent.click(await screen.findByRole("button", { name: "Record a Repayment" }));
  fill("From", "theo");
  fill("Amount", "50");
  fill("Date paid", "2027-02-10");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));
  await waitFor(() => expect(listed()).toHaveLength(1));
  await openTab("Expenses");

  const updated = await screen.findByRole("list", { name: "Trip totals" });
  expect(within(updated).getByText("Received").parentElement).toHaveTextContent("50.00");
});

test("All groups Repayments by Traveler in roster order, leaving out those with none, with each one's total and the grand total", async () => {
  fakeApi({
    travelers: [OLIVIA, MAX, THEO, UMA],
    repayments: [
      repayment({ id: "r3", travelerId: "theo", name: "Theo", amount: 30_00, date: "2027-02-03" }),
      repayment({ id: "r2", travelerId: "uma", name: "Uma", amount: 5_00, date: "2027-02-02" }),
      repayment({ id: "r1", travelerId: "theo", name: "Theo", amount: 20_00, date: "2027-02-01" }),
    ],
  });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  // Max has none, so has no group; Theo comes before Uma, as on the roster.
  expect(headings()).toEqual(["Theo50.00", "Uma5.00"]);
  expect(screen.getByText("3 Repayments").parentElement).toHaveTextContent("Total 55.00");
  // Newest first within a group.
  const theos = within(screen.getByRole("list", { name: "Theo Repayments" })).getAllByRole("listitem");
  expect(theos.map((li) => li.textContent)).toEqual([expect.stringContaining("30.00"), expect.stringContaining("20.00")]);
});

test("there's a chip per Traveler in roster order: never the Conductor, and a deactivated one only with Repayments", async () => {
  fakeApi({
    travelers: [OLIVIA, MAX, { ...THEO, active: false }, { ...UMA, active: false }],
    repayments: [repayment({ travelerId: "uma", name: "Uma" })],
  });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  expect(chips()).toEqual({ names: ["All", "Max", "Uma"], on: "All" });
});

test("a Traveler's chip shows their figures, then only their Repayments, newest first", async () => {
  fakeApi({
    repayments: [
      repayment({ id: "r3", travelerId: "theo", name: "Theo", amount: 30_00, date: "2027-02-03" }),
      repayment({ id: "r2", travelerId: "max", name: "Max", amount: 5_00, date: "2027-02-02" }),
      repayment({ id: "r1", travelerId: "theo", name: "Theo", amount: 20_00, date: "2027-02-01" }),
    ],
  });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  chip("Theo");

  const summary = screen.getByRole("region", { name: "Theo's Balance" });
  expect(summary).toHaveTextContent("Shares100.00");
  expect(summary).toHaveTextContent("Repaid50.00");
  expect(summary).toHaveTextContent("Balance50.00");
  expect(listed()).toEqual([expect.stringContaining("30.00"), expect.stringContaining("20.00")]);
  expect(listed().join()).not.toContain("Max");
});

test("a Traveler with no Repayments still has a chip, with their figures and nothing listed", async () => {
  fakeApi({ repayments: [repayment()] });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  chip("Max");

  expect(screen.getByRole("region", { name: "Max's Balance" })).toHaveTextContent("Balance100.00");
  expect(screen.getByText("No Repayments yet.")).toBeInTheDocument();
  expect(listed()).toEqual([]);
});

test("recording a Repayment from a Traveler's chip updates their figures and keeps the chip on", async () => {
  fakeApi({ repayments: [repayment({ amount: 20_00 })] });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  chip("Theo");
  expect(screen.getByRole("region", { name: "Theo's Balance" })).toHaveTextContent("Repaid20.00");

  fireEvent.click(screen.getByRole("button", { name: "Record a Repayment" }));
  fill("From", "theo");
  fill("Amount", "80");
  fill("Date paid", "2027-02-10");
  fireEvent.submit(screen.getByRole("button", { name: "Save Repayment" }));

  await waitFor(() => expect(screen.getByRole("region", { name: "Theo's Balance" })).toHaveTextContent("Repaid100.00"));
  expect(screen.getByRole("region", { name: "Theo's Balance" })).toHaveTextContent("BalanceSettled up");
  expect(chips().on).toBe("Theo");
  expect(listed()).toHaveLength(2);
});

test("tapping a Traveler on the Dashboard opens their Repayments", async () => {
  fakeApi({ repayments: [repayment(), repayment({ id: "r2", travelerId: "max", name: "Max", amount: 5_00 })] });
  render(<App />);
  await openTab("Expenses");

  fireEvent.click(await screen.findByRole("button", { name: "Theo's Repayments" }));

  const tabs = screen.getByRole("navigation", { name: "Screens" });
  expect(within(tabs).getByRole("button", { name: "Repayments" })).toHaveAttribute("aria-current", "page");
  await screen.findByRole("region", { name: "Theo's Balance" });
  expect(chips().on).toBe("Theo");
  expect(listed()).toEqual([expect.stringContaining("1,330.00")]);
});

test("a Repayment the Conductor sent isn't listed among the ones they received", async () => {
  // A Repayment the Conductor sent comes with who it went to (sentTo), not who it was from (ADR 0012).
  const { travelerId, name, ...fields } = repayment({ id: "r9", amount: 15_00 });
  const sentByTheConductor = { ...fields, sentTo: { travelerId, name } } as unknown as Repayment;
  fakeApi({ repayments: [repayment({ id: "r1", amount: 20_00 }), sentByTheConductor] });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  expect(headings()).toEqual(["Theo20.00"]);
  expect(screen.getByText("1 Repayment").parentElement).toHaveTextContent("Total 20.00");
});

test("a Traveler's chip shows what went the other way too, so their figures add up to the Balance", async () => {
  // Theo paid for something with Olivia's 150.00 Share in it, and Olivia sent him 20.00: she owes him 30.00.
  fakeApi({ otherWay: { theo: { conductorShares: 150_00, conductorRepaid: 20_00 } } });
  render(<App />);
  await openTab("Repayments");

  await screen.findByRole("group", { name: "Traveler" });
  chip("Theo");

  const summary = screen.getByRole("region", { name: "Theo's Balance" });
  expect(summary).toHaveTextContent("Shares100.00− 150.00 yours");
  expect(summary).toHaveTextContent("Repaid0.00− 20.00 yours");
  expect(summary).toHaveTextContent("Balance30.00 You owe them");
});
