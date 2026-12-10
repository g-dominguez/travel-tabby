import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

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

  const picker = await screen.findByRole("combobox", { name: "Preview as" });
  // Every Traveler but the Conductor, deactivated ones too: they can still sign in.
  expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a Traveler", "Max", "Theo"]);
  const before = requests.length;
  fireEvent.change(picker, { target: { value: "theo" } });

  const banner = await screen.findByRole("region", { name: "Preview" });
  expect(banner).toHaveTextContent("Previewing as Theo");
  expect(banner).toHaveTextContent("Read-only");
  expect(await screen.findByRole("list", { name: "Your Balance" })).toHaveTextContent("40.00");
  expect(screen.queryByRole("region", { name: "Dashboard" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit Trip" })).not.toBeInTheDocument();

  const during = requests.slice(before);
  expect(during.length).toBeGreaterThan(0);
  expect(during.every((r) => r.previewAs === "theo")).toBe(true);
});

test("leaving the preview goes back to the Conductor's own view", async () => {
  const requests = fakeApi();
  render(<App />);
  fireEvent.change(await screen.findByRole("combobox", { name: "Preview as" }), { target: { value: "theo" } });
  const banner = await screen.findByRole("region", { name: "Preview" });
  await screen.findByRole("list", { name: "Your Balance" });

  const before = requests.length;
  fireEvent.click(within(banner).getByRole("button", { name: "Exit preview" }));

  expect(await screen.findByRole("region", { name: "Dashboard" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Preview" })).not.toBeInTheDocument();
  expect(requests.slice(before).every((r) => r.previewAs === null)).toBe(true);
});

test("a Traveler has no way to preview", async () => {
  fakeApi({ isConductor: false });
  render(<App />);

  await screen.findByRole("list", { name: "Your Balance" });
  expect(screen.queryByRole("combobox", { name: "Preview as" })).not.toBeInTheDocument();
});
