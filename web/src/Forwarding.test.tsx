import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

/*
 * A Trip's Forwarding Address on the Conductor's Trip tab (ADR 0007): turning forwarding
 * on, copying the address, replacing it and turning it off. Travelers never see it.
 */

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };

const TRIP_ID = "europe";
const FIRST = "trip-k7m2xq9a@in.travel-tabby.com";
const SECOND = "trip-p4w8hn3c@in.travel-tabby.com";

function signedIn() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
}

/** Stands in for our API, with the Forwarding Address it would keep. */
function fakeApi({ isConductor = true, receivesEmail = true, address = null as string | null } = {}) {
  const sent: { method: string; url: string }[] = [];
  const fresh = [FIRST, SECOND].filter((a) => a !== address); // like the real API: never the address it already has
  const trip = {
    id: TRIP_ID,
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ name: "Olivia" }, { name: "Theo" }],
    viewer: { isConductor },
    ...(isConductor && {
      travelers: [
        { id: "t0", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" },
        { id: "t1", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "notSignedIn" },
      ],
    }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (url === "/config.json") return Response.json(CONFIG);
      sent.push({ method, url });
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === `/api/trips/${TRIP_ID}`) return Response.json(trip);
      if (url === `/api/trips/${TRIP_ID}/forwarding`) {
        if (!isConductor) return Response.json({ error: "only the Conductor can do that" }, { status: 403 });
        if (method === "POST") address = fresh.shift()!;
        if (method === "DELETE") address = null;
        return Response.json({ address, receivesEmail });
      }
      if (url.endsWith("/expenses")) return Response.json(isConductor ? { expenses: [] } : { expenses: [], byCategory: [] });
      if (url.endsWith("/repayments")) return Response.json({ repayments: [] });
      if (url.endsWith("/dashboard")) {
        return Response.json({ totals: { totalCharged: 0, conductorShares: 0, owedByOthers: 0, received: 0, outstanding: 0 }, travelers: [] });
      }
      if (url.endsWith("/balance")) {
        return Response.json({ totalShares: 0, totalRepaid: 0, balance: 0, status: null, howToPay: "", repayments: [] });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { sent };
}

function forwardingCard() {
  return screen.findByRole("region", { name: "Email forwarding" });
}

beforeEach(() => {
  localStorage.clear();
  signedIn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the Conductor turns forwarding on and sees the Trip's address", async () => {
  fakeApi();
  render(<App />);
  await openTab("Trip");

  fireEvent.click(within(await forwardingCard()).getByRole("button", { name: "Turn on email forwarding" }));

  const card = await forwardingCard();
  expect(await within(card).findByText(FIRST)).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "Copy" })).toBeInTheDocument();
  expect(within(card).queryByText(/doesn't receive email/)).not.toBeInTheDocument();
});

test("the address can be copied", async () => {
  fakeApi({ address: FIRST });
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<App />);
  await openTab("Trip");

  fireEvent.click(within(await forwardingCard()).getByRole("button", { name: "Copy" }));

  expect(writeText).toHaveBeenCalledWith(FIRST);
  expect(await within(await forwardingCard()).findByText("Copied")).toBeInTheDocument();
});

test("a new address replaces the old one once the Conductor confirms", async () => {
  fakeApi({ address: FIRST });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Trip");
  const card = await forwardingCard();
  await within(card).findByText(FIRST);

  fireEvent.click(within(card).getByRole("button", { name: "New address" }));

  expect(confirm).toHaveBeenCalledOnce();
  expect(await within(card).findByText(SECOND)).toBeInTheDocument();
  expect(within(card).queryByText(FIRST)).not.toBeInTheDocument();
});

test("turning forwarding off, once confirmed, leaves the Trip with no address", async () => {
  const { sent } = fakeApi({ address: FIRST });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Trip");
  const card = await forwardingCard();
  await within(card).findByText(FIRST);

  fireEvent.click(within(card).getByRole("button", { name: "Turn off" }));

  expect(await within(card).findByRole("button", { name: "Turn on email forwarding" })).toBeInTheDocument();
  expect(within(card).queryByText(FIRST)).not.toBeInTheDocument();
  expect(sent).toContainEqual({ method: "DELETE", url: `/api/trips/${TRIP_ID}/forwarding` });
});

test("cancelling keeps the address and sends nothing", async () => {
  const { sent } = fakeApi({ address: FIRST });
  vi.stubGlobal("confirm", vi.fn(() => false));
  render(<App />);
  await openTab("Trip");
  const card = await forwardingCard();
  await within(card).findByText(FIRST);

  fireEvent.click(within(card).getByRole("button", { name: "New address" }));
  fireEvent.click(within(card).getByRole("button", { name: "Turn off" }));

  expect(within(card).getByText(FIRST)).toBeInTheDocument();
  expect(sent.filter((r) => r.url.endsWith("/forwarding") && r.method !== "GET")).toEqual([]);
});

test("on the demo, the address says it doesn't receive email", async () => {
  fakeApi({ address: FIRST, receivesEmail: false });
  render(<App />);
  await openTab("Trip");

  expect(await within(await forwardingCard()).findByText(/doesn't receive email/)).toBeInTheDocument();
});

test("a Traveler sees no forwarding, and the app never asks for it", async () => {
  const { sent } = fakeApi({ isConductor: false });
  render(<App />);
  // Travelers have no Trip tab, so wait for Home instead.
  await screen.findByRole("region", { name: "Overview" });
  // On any tab, shown or not.
  expect(screen.queryByRole("region", { name: "Email forwarding", hidden: true })).not.toBeInTheDocument();
  await waitFor(() => expect(sent.some((r) => r.url.endsWith("/forwarding"))).toBe(false));
});
