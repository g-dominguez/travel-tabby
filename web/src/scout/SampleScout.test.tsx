// Made-up Briefs and fares only: the repo is public, and the demo never shows seats.aero data.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../App";

/*
 * The demo's sample Travel Scout (#137, ADR 0011). The demo Conductor's Scout switch opens made-up Briefs
 * bundled with the app: every screen works for reading, nothing can start or change a Brief, and no
 * request ever leaves the app.
 */

const CONFIG = {
  region: "us-east-1",
  userPoolId: "us-east-1_test",
  userPoolClientId: "client-1",
  demoUsers: { conductor: "conductor@demo.example.com", traveler: "traveler@demo.example.com", secondTraveler: "traveler2@demo.example.com" },
  scoutDemo: true,
};

/** The demo's own API (no Trips), signed in as the demo Conductor. Records every request that leaves the app. */
function demoBackend() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
  const leftTheApp: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/config.json") return Response.json(CONFIG);
      if (!url.startsWith("/")) {
        leftTheApp.push(url);
        return Response.json({ message: "nope" }, { status: 500 });
      }
      if (url === "/api/me") return Response.json({ email: "conductor@demo.example.com", isConductor: true });
      if (url === "/api/trips") return Response.json({ trips: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { leftTheApp };
}

async function openScout() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Scout" }));
  await screen.findByRole("heading", { level: 1, name: "Travel Scout" });
}

async function openBrief(title: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: title }));
  return screen.findByRole("heading", { level: 2, name: title });
}

/** Let pending answers land and the page re-render. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  localStorage.clear();
  window.scrollTo = vi.fn() as any;
});
afterEach(() => vi.unstubAllGlobals());

test("the sample Scout says it's sample data, turns off New Brief, and lists its sample Briefs", async () => {
  const { leftTheApp } = demoBackend();
  await openScout();

  expect(await screen.findByText(/Sample data/)).toBeInTheDocument();
  expect(screen.getByText(/live daily search limits/)).toBeInTheDocument();
  expect(screen.getByLabelText("Describe the trip")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();

  expect(await screen.findByRole("button", { name: /Four of us, New York to Lisbon by June 3.*running/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Porto to London, one way, June 14.*running/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Two of us, Boston to Rome.*version 1 to approve/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Chicago to Tokyo.*drafting/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Seattle to Honolulu.*paused/ })).toBeInTheDocument();

  await settle();
  expect(leftTheApp).toEqual([]);
});

test("the Brief still being written shows Scout's questions in the chat", async () => {
  demoBackend();
  await openScout();
  await openBrief(/Chicago to Tokyo/);

  const chat = screen.getByRole("list", { name: "Chat" });
  expect(within(chat).getByText("Chicago to Tokyo in April, with points.")).toBeInTheDocument();
  expect(within(chat).getByText(/How many of you are going/)).toBeInTheDocument();
});

test("the Brief waiting for approval shows its Brief card, and approving it only says the sample can't change", async () => {
  const { leftTheApp } = demoBackend();
  await openScout();
  await openBrief(/Two of us, Boston to Rome/);

  expect(screen.getByRole("heading", { name: "Brief, version 1" })).toBeInTheDocument();
  expect(screen.getByText("Boston (BOS)")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approve version 1" }));

  expect(await screen.findByText(/sample Brief, so it can't be changed/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approve version 1" })).toBeInTheDocument();
  await settle();
  expect(leftTheApp).toEqual([]);
});

test("the paused Brief shows paused and a Resume button, and resuming it only says the sample can't change", async () => {
  const { leftTheApp } = demoBackend();
  await openScout();
  await openBrief(/Seattle to Honolulu/);

  expect(screen.getByText(/^paused, version 1$/)).toBeInTheDocument();
  expect(screen.getByText(/^Paused\./)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));

  expect(await screen.findByText(/sample Brief, so it can't be changed/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  await settle();
  expect(leftTheApp).toEqual([]);
});

async function openProposals() {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Screens" })).getByRole("button", { name: "Proposals" }));
  return screen.findByRole("region", { name: "Proposals" });
}

test("the running award Brief shows its Picks and Proposals, one of them with a connecting train", async () => {
  demoBackend();
  await openScout();
  await openBrief(/New York to Lisbon/);

  const proposals = await openProposals();
  const picks = within(proposals).getByLabelText("Picks");
  expect(within(picks).getByText("Fewest points")).toBeInTheDocument();
  expect(within(picks).getByText("Least cash")).toBeInTheDocument();

  fireEvent.click(within(proposals).getByRole("button", { name: /^New York/ }));
  expect(within(proposals).getByText(/lands OPO Jun 2, 07:50/)).toBeInTheDocument();
  expect(within(proposals).getByText(/then train Porto to Lisbon/)).toBeInTheDocument();
});

test("opening a sample Proposal shows it without a recheck, with made-up booking links, and nothing leaves the app", async () => {
  const { leftTheApp } = demoBackend();
  await openScout();
  await openBrief(/New York to Lisbon/);

  const proposals = await openProposals();
  const fewest = within(proposals).getByText("Fewest points").parentElement!;
  fireEvent.click(within(fewest).getByRole("button", { name: "Open" }));

  expect(await within(fewest).findByText(/sample Proposal, so its seats aren't rechecked/)).toBeInTheDocument();
  expect(within(fewest).getByRole("link", { name: "Sample Air Club" }).getAttribute("href")).toMatch(/^https:\/\/example\.com\//);
  expect(screen.getByText("20 calls a day, 4 used today")).toBeInTheDocument();
  await settle();
  expect(leftTheApp).toEqual([]);
});

test("the running Cash Brief shows its cheapest fare and fares by cabin, each searching a made-up address", async () => {
  demoBackend();
  await openScout();
  await openBrief(/Porto to London/);

  const proposals = await openProposals();
  const cheapest = within(proposals).getByRole("region", { name: "Cheapest" });
  expect(within(cheapest).getByText("$596")).toBeInTheDocument();
  const economy = within(proposals).getByRole("region", { name: "economy" });
  const fares = within(economy).getAllByRole("listitem");
  expect(fares.length).toBeGreaterThan(1);
  for (const fare of fares) {
    expect(within(fare).getByRole("link", { name: "Search on Google Flights" }).getAttribute("href")).toMatch(/^https:\/\/example\.com\//);
  }
});

test("sending a message in a sample Brief only says the sample can't change, and the chat stays as it was", async () => {
  const { leftTheApp } = demoBackend();
  await openScout();
  await openBrief(/Chicago to Tokyo/);

  fireEvent.change(screen.getByLabelText("Message to Travel Scout"), { target: { value: "Two of us, April 10" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  expect(await screen.findByText(/sample Brief, so it can't be changed/)).toBeInTheDocument();
  expect(within(screen.getByRole("list", { name: "Chat" })).queryByText("Two of us, April 10")).not.toBeInTheDocument();
  await settle();
  expect(leftTheApp).toEqual([]);
});
