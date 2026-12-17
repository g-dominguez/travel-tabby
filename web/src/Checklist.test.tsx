import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

/*
 * Each Traveler's own Checklist on the Trip tab (ADR 0009): they add, edit, tick, untick and
 * delete their own items, each Private or Shared, and read everyone else's Shared items below,
 * read-only, with the author's name and whether they've ticked it. What anyone may see or do
 * is the API's decision; the screen shows what it's told.
 */

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };
const TRIP_ID = "europe";
const CHECKLIST = `/api/trips/${TRIP_ID}/checklist`;

type Item = { id: string; text: string; shared: boolean; ticked: boolean };
type SharedItem = { id: string; authorId: string; authorName: string; text: string; ticked: boolean; canDelete: boolean };

function signedIn() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
}

/** Stands in for our API as Theo (or Olivia, the Conductor), with the Checklist it would keep. */
function fakeApi({
  isConductor = false,
  canWrite = true,
  mine = [] as Item[],
  shared = [] as SharedItem[],
  /** How the API answers a write, if not with success. */
  writeAnswer = null as Response | null,
} = {}) {
  const you = isConductor ? "olivia" : "theo";
  const sent: { method: string; url: string; body: unknown }[] = [];
  const trip = {
    id: TRIP_ID,
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ name: "Olivia" }, { name: "Theo" }, { name: "Max" }],
    viewer: { isConductor },
    ...(isConductor && {
      travelers: [
        { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" },
        { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "signedIn" },
      ],
    }),
  };
  let next = 1;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (url === "/config.json") return Response.json(CONFIG);
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      sent.push({ method, url, body });
      if (url === "/api/me") return Response.json({ email: `${you}@example.com`, isConductor });
      if (url === "/api/trips") return Response.json({ trips: [trip] });
      if (url === `/api/trips/${TRIP_ID}`) return Response.json(trip);
      if (url === `/api/trips/${TRIP_ID}/notes`) return Response.json({ you: { id: you, canWrite }, mine: null, shared: [] });
      if (url === CHECKLIST && method === "GET") return Response.json({ you: { id: you, canWrite }, mine, shared });
      if (url.startsWith(CHECKLIST) && method !== "GET" && writeAnswer) return writeAnswer;
      if (url === CHECKLIST && method === "POST") {
        const item = { id: `new-${next++}`, ...(body as { text: string; shared: boolean }), ticked: false };
        mine = [...mine, item];
        return Response.json(item, { status: 201 });
      }
      if (url.startsWith(`${CHECKLIST}/`) && method === "PUT") {
        const item = { id: url.split("/").pop()!, ...(body as Omit<Item, "id">) };
        mine = mine.map((i) => (i.id === item.id ? item : i));
        return Response.json(item);
      }
      if (url.startsWith(`${CHECKLIST}/`) && method === "DELETE") {
        const id = url.split("/").pop();
        mine = mine.filter((i) => i.id !== id);
        shared = shared.filter((i) => i.id !== id);
        return Response.json(null);
      }
      if (url.endsWith("/forwarding")) return Response.json({ address: null, receivesEmail: true });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { sent };
}

function yourChecklist() {
  return screen.findByRole("region", { name: "Your checklist" });
}

beforeEach(() => {
  localStorage.clear();
  signedIn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a Traveler adds an item to their Checklist, Private unless they share it", async () => {
  const { sent } = fakeApi();
  render(<App />);
  await openTab("Trip");

  const card = await yourChecklist();
  fireEvent.change(within(card).getByRole("textbox", { name: "New item" }), { target: { value: "Bring a UK plug adapter" } });
  expect(within(card).getByRole("checkbox", { name: "Share with everyone on the Trip" })).not.toBeChecked();
  fireEvent.click(within(card).getByRole("button", { name: "Add" }));

  const item = await within(card).findByRole("checkbox", { name: "Bring a UK plug adapter" });
  expect(item).not.toBeChecked();
  expect(within(card).getByRole("listitem")).toHaveTextContent("Private");
  expect(within(card).getByRole("textbox", { name: "New item" })).toHaveValue("");
  expect(sent).toContainEqual({ method: "POST", url: CHECKLIST, body: { text: "Bring a UK plug adapter", shared: false } });
});

const ADAPTER: Item = { id: "adapter", text: "Bring a UK plug adapter", shared: false, ticked: false };

test("a Traveler ticks and unticks their own item", async () => {
  const { sent } = fakeApi({ mine: [ADAPTER] });
  render(<App />);
  await openTab("Trip");

  fireEvent.click(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" }));

  await waitFor(async () => expect(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" })).toBeChecked());
  expect(sent).toContainEqual({ method: "PUT", url: `${CHECKLIST}/adapter`, body: { text: "Bring a UK plug adapter", shared: false, ticked: true } });
  fireEvent.click(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" }));
  await waitFor(async () => expect(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" })).not.toBeChecked());
});

test("a Traveler edits their item's text and shares it", async () => {
  const { sent } = fakeApi({ mine: [{ ...ADAPTER, text: "Bring a plug adapter", ticked: true }] });
  render(<App />);
  await openTab("Trip");

  fireEvent.click(within(await yourChecklist()).getByRole("button", { name: "Edit Bring a plug adapter" }));
  const card = await yourChecklist();
  fireEvent.change(within(card).getByRole("textbox", { name: "Item" }), { target: { value: "Bring a UK plug adapter" } });
  fireEvent.click(within(card).getByRole("checkbox", { name: "Shared with everyone on the Trip" }));
  fireEvent.click(within(card).getByRole("button", { name: "Save" }));

  const item = await within(card).findByRole("checkbox", { name: "Bring a UK plug adapter" });
  expect(item).toBeChecked();
  expect(within(card).getByRole("listitem")).toHaveTextContent("Shared");
  expect(sent).toContainEqual({ method: "PUT", url: `${CHECKLIST}/adapter`, body: { text: "Bring a UK plug adapter", shared: true, ticked: true } });
});

test("a Traveler deletes their own item", async () => {
  const { sent } = fakeApi({ mine: [ADAPTER] });
  render(<App />);
  await openTab("Trip");

  fireEvent.click(within(await yourChecklist()).getByRole("button", { name: "Delete Bring a UK plug adapter" }));

  await waitFor(() => expect(screen.queryByText("Bring a UK plug adapter")).not.toBeInTheDocument());
  expect(sent).toContainEqual({ method: "DELETE", url: `${CHECKLIST}/adapter`, body: undefined });
});

const MAXS_ITEM: SharedItem = { id: "sunscreen", authorId: "max", authorName: "Max", text: "Pack sunscreen", ticked: true, canDelete: false };

function sharedByOthers() {
  return within(screen.getByRole("region", { name: "Your checklist" })).findByRole("region", { name: "Shared by others" });
}

test("everyone reads the others' Shared items with the author and whether they've ticked it, and can't tick or change them", async () => {
  fakeApi({ shared: [MAXS_ITEM, { ...MAXS_ITEM, id: "towel", text: "Bring a towel", ticked: false }] });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  const [sunscreen, towel] = within(await sharedByOthers()).getAllByRole("listitem");
  expect(sunscreen).toHaveTextContent("Max");
  expect(sunscreen).toHaveTextContent("Pack sunscreen");
  expect(sunscreen).toHaveTextContent("Done");
  expect(towel).toHaveTextContent("Not done yet");
  expect(within(await sharedByOthers()).queryByRole("checkbox")).not.toBeInTheDocument();
  expect(within(await sharedByOthers()).queryByRole("button")).not.toBeInTheDocument();
});

test("the Conductor can delete someone else's Shared item, but never edit or tick it", async () => {
  const { sent } = fakeApi({ isConductor: true, shared: [{ ...MAXS_ITEM, canDelete: true }] });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  const list = await sharedByOthers();
  expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["Delete"]);
  fireEvent.click(within(list).getByRole("button", { name: "Delete Max's item: Pack sunscreen" }));

  await waitFor(() => expect(screen.queryByText("Pack sunscreen")).not.toBeInTheDocument());
  expect(sent).toContainEqual({ method: "DELETE", url: `${CHECKLIST}/sunscreen`, body: undefined });
});

test("with nothing shared by others, there's no list of them", async () => {
  fakeApi({ mine: [ADAPTER] });
  render(<App />);
  await openTab("Trip");

  await within(await yourChecklist()).findByText("Bring a UK plug adapter");
  expect(within(await yourChecklist()).queryByRole("region", { name: "Shared by others" })).not.toBeInTheDocument();
});

test("in a preview or once deactivated, the Checklist is shown read-only", async () => {
  fakeApi({ canWrite: false, mine: [{ ...ADAPTER, ticked: true }] });
  render(<App />);
  await openTab("Trip");

  const card = await yourChecklist();
  const item = await within(card).findByRole("checkbox", { name: "Bring a UK plug adapter" });
  expect(item).toBeChecked();
  expect(item).toBeDisabled();
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
});

test("with nothing on the list and no way to add, it says so", async () => {
  fakeApi({ canWrite: false });
  render(<App />);
  await openTab("Trip");

  expect(await yourChecklist()).toHaveTextContent("Nothing on this checklist.");
});

test("a refused change says why, and leaves the item as it was", async () => {
  fakeApi({ mine: [ADAPTER], writeAnswer: Response.json({ error: "a deactivated Traveler can't change anything" }, { status: 403 }) });
  render(<App />);
  await openTab("Trip");

  fireEvent.click(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" }));

  expect(await within(await yourChecklist()).findByRole("alert")).toHaveTextContent("a deactivated Traveler can't change anything");
  expect(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" })).not.toBeChecked();
});
