import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

const TRIP = {
  id: "europe",
  name: "Europe 2027",
  startDate: "2027-06-01",
  endDate: "2027-06-15",
  currency: "USD",
  howToPay: "Venmo @olivia",
  roster: [{ name: "Olivia" }, { name: "Theo" }],
};
const CONDUCTORS_TRIP = {
  ...TRIP,
  viewer: { isConductor: true },
  travelers: [
    { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true },
    { id: "max", name: "Max", email: "max@example.com", isConductor: false, active: false },
    { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true },
  ],
};
const THEOS_TRIP = { ...TRIP, viewer: { isConductor: false } };
const THEOS_BALANCE = { totalShares: 100_00, totalRepaid: 60_00, balance: 40_00, status: "Partially paid", howToPay: "Venmo @olivia", repayments: [] };
const DASHBOARD = {
  totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 },
  travelers: [],
};

type Request = { url: string; previewAs: string | null };

/**
 * Signed in as Olivia, the Conductor (or as Theo). Stands in for our API: a request
 * carrying X-Preview-As: theo gets exactly what Theo would get.
 */
function fakeApi({ isConductor = true } = {}) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/config.json") return Response.json(CONFIG);
      const previewAs = new Headers(init?.headers).get("x-preview-as");
      requests.push({ url, previewAs });
      const asConductor = isConductor && previewAs === null;
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [TRIP] });
      if (url === "/api/trips/europe") return Response.json(asConductor ? CONDUCTORS_TRIP : THEOS_TRIP);
      if (url === "/api/trips/europe/expenses") return Response.json({ expenses: [], byCategory: [] });
      if (url === "/api/trips/europe/repayments") return Response.json({ repayments: [] });
      if (url === "/api/trips/europe/balance") return Response.json(THEOS_BALANCE);
      if (url === "/api/trips/europe/dashboard") return Response.json(DASHBOARD);
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return requests;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

test("the Conductor can preview the Trip as any Traveler, and sees exactly what they see", async () => {
  const requests = fakeApi();
  render(<App />);
  await openTab("Trip");

  const picker = await screen.findByRole("combobox", { name: "Preview as" });
  // Let the Conductor's own screens finish asking first, so only the preview's requests are counted below.
  await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  // Every Traveler but the Conductor, deactivated ones too: they can still sign in.
  expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a Traveler", "Max", "Theo"]);
  const before = requests.length;
  fireEvent.change(picker, { target: { value: "theo" } });

  const banner = await screen.findByRole("region", { name: "Preview" });
  expect(banner).toHaveTextContent("Previewing as Theo");
  expect(banner).toHaveTextContent("Read-only");
  // Theo's Balance, on their Expenses tab (hidden until it's opened).
  expect(await screen.findByRole("list", { name: "Your Balance", hidden: true })).toHaveTextContent("40.00");
  // On any tab, shown or not.
  expect(screen.queryByRole("region", { name: "Dashboard", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit Trip", hidden: true })).not.toBeInTheDocument();

  const during = requests.slice(before);
  expect(during.length).toBeGreaterThan(0);
  expect(during.every((r) => r.previewAs === "theo")).toBe(true);
});

test("leaving the preview goes back to the Conductor's own view", async () => {
  const requests = fakeApi();
  render(<App />);
  await openTab("Trip");
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  const banner = await screen.findByRole("region", { name: "Preview" });
  await screen.findByRole("list", { name: "Your Balance", hidden: true });
  // The other tabs load too, while hidden: let them finish so only requests after the exit are counted.
  await waitFor(() => expect(screen.queryAllByRole("status", { hidden: true })).toHaveLength(0));

  const before = requests.length;
  fireEvent.click(within(banner).getByRole("button", { name: "Exit preview" }));

  // The Conductor's own Dashboard (on their Expenses tab) is back.
  expect(await screen.findByRole("region", { name: "Dashboard", hidden: true })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Preview" })).not.toBeInTheDocument();
  expect(requests.slice(before).every((r) => r.previewAs === null)).toBe(true);
});

test("a preview has no Sign out button, so a stray tap can't sign the Conductor out; leaving it brings it back", async () => {
  fakeApi();
  render(<App />);
  await openTab("Trip");
  expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();

  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  const banner = await screen.findByRole("region", { name: "Preview" });

  expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  fireEvent.click(within(banner).getByRole("button", { name: "Exit preview" }));
  expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();
});

test("a Traveler has no way to preview", async () => {
  fakeApi({ isConductor: false });
  render(<App />);

  await screen.findByRole("list", { name: "Your Balance", hidden: true });
  expect(screen.queryByRole("combobox", { name: "Preview as", hidden: true })).not.toBeInTheDocument();
});

test("a preview shows the Traveler's tabs, with the banner on every one", async () => {
  fakeApi();
  render(<App />);
  await openTab("Trip");
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  await screen.findByRole("list", { name: "Your Balance", hidden: true });

  const tabs = screen.getByRole("navigation", { name: "Screens" });
  expect(within(tabs).getAllByRole("button").map((b) => b.textContent)).toEqual(["Home", "Itinerary", "Expenses"]);
  // It opens on Home, wherever the Conductor started it from.
  expect(within(tabs).getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  for (const name of ["Itinerary", "Expenses", "Home"]) {
    fireEvent.click(within(tabs).getByRole("button", { name }));
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();
  }
  // The Conductor's own controls aren't part of what Theo sees, on any tab.
  expect(screen.queryByRole("button", { name: "New Trip", hidden: true })).not.toBeInTheDocument();
});
