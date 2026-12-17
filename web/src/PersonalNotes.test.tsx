import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { openTab } from "./testing";

/*
 * Personal Notes on the Trip, on everyone's Home (ADR 0009): each person writes their own note on
 * the Trip, Private or Shared, deletes it when they like, and reads the others' Shared ones below
 * it. What anyone may see or do is the API's decision; the screen shows what it's told.
 */

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };
const TRIP_ID = "europe";

type Note = { text: string; shared: boolean };
type SharedNote = { authorId: string; authorName: string; text: string; canDelete: boolean };

function signedIn() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem("travel-tabby.tokens", JSON.stringify({ idToken: `h.${payload}.s`, refreshToken: "r" }));
}

/** Stands in for our API as Theo (or Olivia, the Conductor), with the notes it would keep. */
function fakeApi({
  isConductor = false,
  canWrite = true,
  mine = null as Note | null,
  shared = [] as SharedNote[],
  /** How the API answers a DELETE, if not with success. */
  deleteAnswer = null as Response | null,
  /** Held open until the test lets it go, to see the screen while a save is on its way. */
  saveHeld = null as Promise<void> | null,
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
      if (url === `/api/trips/${TRIP_ID}/notes`) return Response.json({ you: { id: you, canWrite }, mine, shared });
      if (url === `/api/trips/${TRIP_ID}/checklist`) return Response.json({ you: { id: you, canWrite, canManageGroupItems: false }, mine: [], shared: [], groupItems: [] });
      if (url === `/api/trips/${TRIP_ID}/notes/${you}` && method === "PUT") {
        if (saveHeld) await saveHeld;
        const note = body as Note;
        mine = note.text.trim() ? note : null;
        return Response.json(mine);
      }
      if (url.startsWith(`/api/trips/${TRIP_ID}/notes/`) && method === "DELETE") {
        if (deleteAnswer) return deleteAnswer;
        if (url.endsWith(`/${you}`)) mine = null;
        shared = shared.filter((n) => !url.endsWith(`/${n.authorId}`));
        return Response.json(null);
      }
      if (url.endsWith("/forwarding")) return Response.json({ address: null, receivesEmail: true });
      // Home's Overview, above the note.
      if (url === `/api/trips/${TRIP_ID}/stops`) return Response.json({ stops: [] });
      if (url === `/api/trips/${TRIP_ID}/plans`) return Response.json({ plans: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
  return { sent };
}

function yourNote() {
  return screen.findByRole("region", { name: "Your note" });
}

beforeEach(() => {
  localStorage.clear();
  signedIn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a Traveler writes their own note on the Trip, Private unless they share it", async () => {
  const { sent } = fakeApi();
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Add a note" }));
  fireEvent.change(within(await yourNote()).getByRole("textbox", { name: "Note" }), { target: { value: "Booking ref ABC123" } });
  expect(within(await yourNote()).getByRole("checkbox", { name: "Share with everyone on the Trip" })).not.toBeChecked();
  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Save" }));

  const card = await yourNote();
  expect(await within(card).findByText("Booking ref ABC123")).toBeInTheDocument();
  expect(card).toHaveTextContent("Private: only you can see this.");
  expect(sent).toContainEqual({ method: "PUT", url: `/api/trips/${TRIP_ID}/notes/theo`, body: { text: "Booking ref ABC123", shared: false } });
});

test("a Traveler switches their note between Private and Shared at any time", async () => {
  const { sent } = fakeApi({ mine: { text: "Meet at the lobby at 8", shared: false } });
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Share it" }));

  await waitFor(async () => expect(await yourNote()).toHaveTextContent("Shared with everyone on the Trip."));
  expect(sent).toContainEqual({ method: "PUT", url: `/api/trips/${TRIP_ID}/notes/theo`, body: { text: "Meet at the lobby at 8", shared: true } });
  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Make it private" }));
  await waitFor(async () => expect(await yourNote()).toHaveTextContent("Private: only you can see this."));
});

test("emptying a note and saving it removes it", async () => {
  fakeApi({ mine: { text: "Meet at the lobby at 8", shared: true } });
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Edit" }));
  fireEvent.change(within(await yourNote()).getByRole("textbox", { name: "Note" }), { target: { value: "  " } });
  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Save" }));

  expect(await within(await yourNote()).findByRole("button", { name: "Add a note" })).toBeInTheDocument();
  expect(screen.queryByText("Meet at the lobby at 8")).not.toBeInTheDocument();
});

test("a Traveler deletes their own note, after saying they're sure", async () => {
  const { sent } = fakeApi({ mine: { text: "Meet at the lobby at 8", shared: true } });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Delete your note" }));

  expect(confirm).toHaveBeenCalledWith("Delete your note on the Trip?");
  expect(await within(await yourNote()).findByRole("button", { name: "Add a note" })).toBeInTheDocument();
  expect(screen.queryByText("Meet at the lobby at 8")).not.toBeInTheDocument();
  expect(sent).toContainEqual({ method: "DELETE", url: `/api/trips/${TRIP_ID}/notes/theo`, body: undefined });
});

test("saying no keeps the note, and nothing is sent", async () => {
  const { sent } = fakeApi({ mine: { text: "Meet at the lobby at 8", shared: false } });
  vi.stubGlobal("confirm", vi.fn(() => false));
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Delete your note" }));

  expect(within(await yourNote()).getByText("Meet at the lobby at 8")).toBeInTheDocument();
  expect(sent.some((r) => r.method === "DELETE")).toBe(false);
});

test("deleting your note when it's already gone shows it gone", async () => {
  fakeApi({ mine: { text: "Meet at the lobby at 8", shared: false }, deleteAnswer: Response.json({ error: "not found" }, { status: 404 }) });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Delete your note" }));

  expect(await within(await yourNote()).findByRole("button", { name: "Add a note" })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a delete that fails says so on your note, and keeps it", async () => {
  fakeApi({ mine: { text: "Meet at the lobby at 8", shared: false }, deleteAnswer: Response.json({ error: "boom" }, { status: 500 }) });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Delete your note" }));

  const card = await yourNote();
  expect(await within(card).findByRole("alert")).toHaveTextContent("That didn't delete. Try again.");
  expect(within(card).getByText("Meet at the lobby at 8")).toBeInTheDocument();
});

const MAXS_NOTE: SharedNote = { authorId: "max", authorName: "Max", text: "I'll bring the adapters", canDelete: false };

function sharedByOthers() {
  return screen.findByRole("region", { name: "Shared by others" });
}

test("everyone reads the others' Shared notes, each with its author's name, and can't change them", async () => {
  fakeApi({ shared: [MAXS_NOTE] });
  render(<App />);
  await openTab("Home");

  const list = within(await sharedByOthers()).getByRole("list");
  expect(within(list).getByRole("listitem")).toHaveTextContent("Max");
  expect(within(list).getByRole("listitem")).toHaveTextContent("I'll bring the adapters");
  expect(within(list).queryByRole("button")).not.toBeInTheDocument();
});

test("the Conductor can delete someone else's Shared note, but never edit it", async () => {
  const { sent } = fakeApi({ isConductor: true, shared: [{ ...MAXS_NOTE, canDelete: true }] });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Home");

  const list = within(await sharedByOthers()).getByRole("list");
  expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["Delete"]);
  fireEvent.click(within(list).getByRole("button", { name: "Delete Max's note" }));

  await waitFor(() => expect(screen.queryByText("I'll bring the adapters")).not.toBeInTheDocument());
  expect(sent).toContainEqual({ method: "DELETE", url: `/api/trips/${TRIP_ID}/notes/max`, body: undefined });
});

test("with nothing shared by others, there's no list of them", async () => {
  fakeApi();
  render(<App />);
  await openTab("Home");
  await yourNote();

  expect(screen.queryByRole("region", { name: "Shared by others" })).not.toBeInTheDocument();
});

test("in a preview or once deactivated, a note is shown read-only", async () => {
  fakeApi({ canWrite: false, mine: { text: "Meet at the lobby at 8", shared: true } });
  render(<App />);
  await openTab("Home");

  const card = await yourNote();
  expect(await within(card).findByText("Meet at the lobby at 8")).toBeInTheDocument();
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
});

test("with no note and no way to write one, there's nothing to add", async () => {
  fakeApi({ canWrite: false });
  render(<App />);
  await openTab("Home");

  expect(within(await yourNote()).queryByRole("button")).not.toBeInTheDocument();
});

test("deleting a Shared note that's already gone takes it off the list", async () => {
  fakeApi({ isConductor: true, shared: [{ ...MAXS_NOTE, canDelete: true }], deleteAnswer: Response.json({ error: "not found" }, { status: 404 }) });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await sharedByOthers()).getByRole("button", { name: "Delete Max's note" }));

  await waitFor(() => expect(screen.queryByText("I'll bring the adapters")).not.toBeInTheDocument());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a refused delete says why on the list of others' notes, not on your own note", async () => {
  fakeApi({
    isConductor: true,
    shared: [{ ...MAXS_NOTE, canDelete: true }],
    deleteAnswer: Response.json({ error: "only its author or the Conductor can delete a Shared Personal Note" }, { status: 403 }),
  });
  vi.stubGlobal("confirm", vi.fn(() => true));
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await sharedByOthers()).getByRole("button", { name: "Delete Max's note" }));

  expect(await within(await sharedByOthers()).findByRole("alert")).toHaveTextContent("only its author or the Conductor can delete");
  expect(within(await yourNote()).queryByRole("alert")).not.toBeInTheDocument();
});

test("while switching a note between Private and Shared, it can't be edited", async () => {
  let letGo = () => {};
  const saveHeld = new Promise<void>((resolve) => (letGo = resolve));
  fakeApi({ mine: { text: "Meet at the lobby at 8", shared: false }, saveHeld });
  render(<App />);
  await openTab("Home");

  fireEvent.click(within(await yourNote()).getByRole("button", { name: "Share it" }));

  expect(within(await yourNote()).getByRole("button", { name: "Edit" })).toBeDisabled();
  letGo();
  await waitFor(async () => expect(await yourNote()).toHaveTextContent("Shared with everyone on the Trip."));
  expect(within(await yourNote()).getByRole("button", { name: "Edit" })).toBeEnabled();
});
