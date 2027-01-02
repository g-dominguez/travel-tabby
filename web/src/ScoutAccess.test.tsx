import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

/*
 * Who gets the Trips | Scout switch (#131, ADR 0011): only a Conductor, only on a stage whose config names
 * Scout's API, and only if Scout's API lets them in. Scout's allow-list lives in Scout, so the app asks:
 * one GET /briefs, and anything but a 200 hides the switch. The demo's Conductor gets a sample Scout
 * instead (#137), and nothing there ever calls Scout.
 */

const SCOUT = "https://scout.example.com";
const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };
const DEMO_USERS = {
  conductor: "conductor@demo.example.com",
  traveler: "traveler@demo.example.com",
  secondTraveler: "traveler2@demo.example.com",
};

function signedIn() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
}

/** Our API (no Trips) and Scout's. Records every request that leaves this app (to Scout, or anywhere). */
function fakeBackend({
  isConductor = true,
  scoutStatus = 200,
  config = { ...CONFIG, scoutApiUrl: SCOUT } as Record<string, unknown>,
} = {}) {
  const toScout: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/config.json") return Response.json(config);
      if (!url.startsWith("/")) {
        toScout.push(url);
        return scoutStatus === 200
          ? Response.json({ threads: [{ thread_id: "t1", title: "Nice to LA by July 19", status: "drafting", pending_version: null }] })
          : Response.json({ message: "This sign-in can't use Travel Scout" }, { status: scoutStatus });
      }
      if (url === "/api/me") return Response.json({ email: "olivia@example.com", isConductor });
      if (url === "/api/trips") return Response.json({ trips: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { toScout };
}

const scoutSwitch = () => screen.queryByRole("button", { name: "Scout" });

/** Let pending answers land and the page re-render, so a switch that was going to show has shown. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  localStorage.clear();
  signedIn();
});
afterEach(() => vi.unstubAllGlobals());

test("a Conductor Scout lets in gets the Trips | Scout switch", async () => {
  fakeBackend();
  render(<App />);

  expect(await screen.findByRole("button", { name: "Scout" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Trips" })).toBeInTheDocument();
});

test("a Traveler gets no switch, and the app never asks Scout", async () => {
  const { toScout } = fakeBackend({ isConductor: false });
  render(<App />);

  await screen.findByText("No Trips yet.");
  expect(scoutSwitch()).not.toBeInTheDocument();
  expect(toScout).toEqual([]);
});

test("a Conductor not on Scout's list (Scout answers 403) gets no switch", async () => {
  const { toScout } = fakeBackend({ scoutStatus: 403 });
  render(<App />);

  await waitFor(() => expect(toScout).toEqual([`${SCOUT}/briefs`]));
  await settle();
  expect(scoutSwitch()).not.toBeInTheDocument();
});

const DEMO_CONFIG = { ...CONFIG, demoUsers: DEMO_USERS, scoutDemo: true, scoutApiUrl: SCOUT };

test("the demo Conductor gets the switch to a sample Scout, and nothing calls Scout, even if its config named Scout", async () => {
  const { toScout } = fakeBackend({ config: DEMO_CONFIG });
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Scout" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Travel Scout" })).toBeInTheDocument();
  await settle();
  expect(toScout).toEqual([]);
});

test("the demo Traveler gets no switch, and nothing calls Scout", async () => {
  const { toScout } = fakeBackend({ isConductor: false, config: DEMO_CONFIG });
  render(<App />);

  await screen.findByText("No Trips yet.");
  await settle();
  expect(scoutSwitch()).not.toBeInTheDocument();
  expect(toScout).toEqual([]);
});

test("with no Scout address in the config, a Conductor gets no switch and nothing calls Scout", async () => {
  const { toScout } = fakeBackend({ config: CONFIG });
  render(<App />);

  await screen.findByText("No Trips yet.");
  await settle();
  expect(scoutSwitch()).not.toBeInTheDocument();
  expect(toScout).toEqual([]);
});

test("Scout opens Scout's Briefs, even with no Trip, and Trips goes back", async () => {
  fakeBackend();
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Scout" }));
  expect(await screen.findByRole("button", { name: /Nice to LA by July 19/ })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "Travel Scout" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Trips" }));
  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
});
