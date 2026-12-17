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
type GroupItem = { id: string; text: string; ticked: boolean; travelers?: { id: string; name: string; ticked: boolean }[] };
const GROUP_ITEMS = `/api/trips/${TRIP_ID}/group-items`;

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
  groupItems = [] as GroupItem[],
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
      if (url === CHECKLIST && method === "GET")
        return Response.json({ you: { id: you, canWrite, canManageGroupItems: canWrite && isConductor }, mine, shared, groupItems });
      if ((url.startsWith(CHECKLIST) || url.startsWith(GROUP_ITEMS)) && method !== "GET" && writeAnswer) return writeAnswer;
      if (url === GROUP_ITEMS && method === "POST") {
        const item = { id: `group-${next++}`, text: (body as { text: string }).text, ticked: false, travelers: [] };
        groupItems = [...groupItems, item];
        return Response.json(item, { status: 201 });
      }
      if (url.startsWith(`${GROUP_ITEMS}/`) && url.endsWith("/tick") && method === "PUT") {
        const id = url.split("/").at(-2)!;
        return Response.json({ id, ticked: (body as { ticked: boolean }).ticked });
      }
      if (url.startsWith(`${GROUP_ITEMS}/`) && method === "PUT") {
        const id = url.split("/").pop()!;
        groupItems = groupItems.map((i) => (i.id === id ? { ...i, text: (body as { text: string }).text } : i));
        return Response.json(groupItems.find((i) => i.id === id));
      }
      if (url.startsWith(`${GROUP_ITEMS}/`) && method === "DELETE") {
        groupItems = groupItems.filter((i) => i.id !== url.split("/").pop());
        return Response.json(null);
      }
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

const PASSPORT: GroupItem = { id: "passport", text: "Passport valid 6+ months", ticked: false };

function groupItemsList() {
  return within(screen.getByRole("region", { name: "Your checklist" })).findByRole("list", { name: "Group Items" });
}

test("a Traveler finds each Group Item on their Checklist, marked as one, and ticks and unticks their own copy", async () => {
  const { sent } = fakeApi({ groupItems: [PASSPORT] });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  const list = await groupItemsList();
  expect(within(list).getByRole("listitem")).toHaveTextContent("Group Item");
  fireEvent.click(within(list).getByRole("checkbox", { name: "Passport valid 6+ months" }));

  await waitFor(async () => expect(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" })).toBeChecked());
  expect(sent).toContainEqual({ method: "PUT", url: `${GROUP_ITEMS}/passport/tick`, body: { ticked: true } });
  fireEvent.click(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" }));
  await waitFor(async () => expect(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" })).not.toBeChecked());
  expect(within(await groupItemsList()).queryByRole("button")).not.toBeInTheDocument();
});

test("a Traveler who can't write sees their tick on a Group Item but can't change it", async () => {
  fakeApi({ canWrite: false, groupItems: [{ ...PASSPORT, ticked: true }] });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  const item = within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" });
  expect(item).toBeChecked();
  expect(item).toBeDisabled();
});

const EVERYONE = [
  { id: "ana", name: "Ana", ticked: false },
  { id: "ben", name: "Ben", ticked: false },
  { id: "max", name: "Max", ticked: true },
  { id: "olivia", name: "Olivia", ticked: true },
];

test("the Conductor sees who hasn't done each Group Item", async () => {
  fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, travelers: EVERYONE }, { id: "insurance", text: "Travel insurance", ticked: true, travelers: EVERYONE.map((t) => ({ ...t, ticked: true })) }] });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  const [passport, insurance] = within(await groupItemsList()).getAllByRole("listitem");
  expect(passport).toHaveTextContent("2 of 4: Ana and Ben not yet");
  expect(insurance).toHaveTextContent("All 4 done");
});

test("when the Conductor ticks a Group Item, their own name comes off who hasn't", async () => {
  fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, travelers: [...EVERYONE.slice(0, 3), { id: "olivia", name: "Olivia", ticked: false }] }] });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" }));

  await waitFor(async () => expect(within(await groupItemsList()).getByRole("listitem")).toHaveTextContent("2 of 4: Ana and Ben not yet"));
});

test("the Conductor adds a Group Item for everyone", async () => {
  const { sent } = fakeApi({ isConductor: true });
  render(<App />);
  await openTab("Trip");

  const card = await yourChecklist();
  fireEvent.change(within(card).getByRole("textbox", { name: "New Group Item" }), { target: { value: "Passport valid 6+ months" } });
  fireEvent.click(within(card).getByRole("button", { name: "Add for everyone" }));

  expect(await within(await groupItemsList()).findByRole("checkbox", { name: "Passport valid 6+ months" })).not.toBeChecked();
  expect(within(card).getByRole("textbox", { name: "New Group Item" })).toHaveValue("");
  expect(sent).toContainEqual({ method: "POST", url: GROUP_ITEMS, body: { text: "Passport valid 6+ months" } });
});

test("the Conductor edits a Group Item's text", async () => {
  const { sent } = fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, text: "Pasport valid", travelers: EVERYONE }] });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("button", { name: "Edit Group Item: Pasport valid" }));
  const list = await groupItemsList();
  fireEvent.change(within(list).getByRole("textbox", { name: "Group Item" }), { target: { value: "Passport valid 6+ months" } });
  fireEvent.click(within(list).getByRole("button", { name: "Save" }));

  expect(await within(list).findByRole("checkbox", { name: "Passport valid 6+ months" })).toBeInTheDocument();
  expect(sent).toContainEqual({ method: "PUT", url: `${GROUP_ITEMS}/passport`, body: { text: "Passport valid 6+ months" } });
});

test("the Conductor deletes a Group Item after a warning that it goes for everyone", async () => {
  const { sent } = fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, travelers: EVERYONE }] });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("button", { name: "Delete Group Item: Passport valid 6+ months" }));

  await waitFor(() => expect(screen.queryByText("Passport valid 6+ months")).not.toBeInTheDocument());
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("everyone's checklist"));
  expect(sent).toContainEqual({ method: "DELETE", url: `${GROUP_ITEMS}/passport`, body: undefined });
});

test("a Traveler isn't offered a way to add Group Items", async () => {
  fakeApi();
  render(<App />);
  await openTab("Trip");

  expect(within(await yourChecklist()).queryByRole("textbox", { name: "New Group Item" })).not.toBeInTheDocument();
});

test("a refused tick says why, and leaves the Group Item as it was", async () => {
  fakeApi({ groupItems: [PASSPORT], writeAnswer: Response.json({ error: "a deactivated Traveler can't change anything" }, { status: 403 }) });
  render(<App />);
  await openTab("Trip");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" }));

  expect(await within(await yourChecklist()).findByRole("alert")).toHaveTextContent("a deactivated Traveler can't change anything");
  expect(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" })).not.toBeChecked();
});
