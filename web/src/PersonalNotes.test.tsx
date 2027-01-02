import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryTripApi } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import { openTab } from "./testing";
import { NotFound } from "./tripApi";

/*
 * The Notes timeline on the Trip, on everyone's Home (ADR 0009, ADR 0010): everyone's Shared
 * Personal Notes and your own Private ones, oldest first, grouped by day. Anyone can add any number.
 * What anyone may see or do is the API's decision; the screen shows what it's told.
 */

type Note = {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  shared: boolean;
  writtenAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
};

/** One of Theo's own notes, as the API sends it to Theo. */
function theos(id: string, text: string, writtenAt: string | null, shared = false): Note {
  return { id, authorId: "theo", authorName: "Theo", text, shared, writtenAt, canEdit: true, canDelete: true };
}

/** Someone else's Shared note: only the Conductor may delete it. */
function others(id: string, authorName: string, text: string, writtenAt: string | null, canDelete = false): Note {
  return { id, authorId: authorName.toLowerCase(), authorName, text, shared: true, writtenAt, canEdit: false, canDelete };
}

/** One Trip as Theo (or Olivia, the Conductor), with the Trip's notes the API would keep, on the in-memory client. */
function fakeApi({
  isConductor = false,
  canWrite = true,
  notes = [] as Note[],
  /** What the API answers a delete with, if not success. */
  deleteFails = null as Error | null,
} = {}) {
  const you = isConductor ? "olivia" : "theo";
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ id: "olivia", name: "Olivia" }, { id: "theo", name: "Theo" }, { id: "max", name: "Max" }],
    viewer: { isConductor, travelerId: isConductor ? "olivia" : "theo", canWrite: true },
    ...(isConductor && {
      travelers: [
        { id: "olivia", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" as const },
        { id: "theo", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "signedIn" as const },
      ],
    }),
  };
  const api = memoryTripApi({
    trips: [
      {
        trip,
        notes: { you: { id: you, canWrite }, on: { trip: notes } },
        checklist: { you: { id: you, canWrite, canManageGroupItems: false }, mine: [], shared: [] },
        derived: { balance: { totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] } },
      },
    ],
  });
  if (deleteFails) api.fail("notes.delete", deleteFails);
  renderTrip(api);
  /** The Trip's notes as the fake now holds them. */
  const stored = () => api.records("europe").notes.on.trip;
  return { api, stored };
}

function notesSection() {
  return screen.findByRole("region", { name: "Notes" });
}

/** The notes on the timeline, in the order shown. */
async function shownNotes() {
  return within(await notesSection()).queryAllByRole("article");
}

function note(text: string) {
  return screen.getByText(text, { exact: false }).closest("article") as HTMLElement;
}

const originalTimeZone = process.env.TZ;

beforeEach(() => {
  // Far from UTC, so a note written late on the 1st in UTC is on the 2nd here: days and times are the reader's own.
  process.env.TZ = "Pacific/Auckland";
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env.TZ = originalTimeZone;
});

test("notes show oldest first, grouped by the reader's own day, each with its author and time", async () => {
  fakeApi({
    notes: [
      others("old", "Max", "Saved before the timeline", null),
      theos("a", "Hotel ref ABC123", "2027-06-01T21:00:00Z"),
      others("b", "Max", "I'll bring the adapters", "2027-06-02T08:30:00Z"),
      theos("c", "Seat 14C", "2027-06-03T01:15:00Z", true),
    ],
  });
  await openTab("Home");

  const section = await notesSection();
  const lines = within(section)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
  // Auckland is UTC+12 in June: 21:00 UTC on the 1st is 9:00 AM on the 2nd, and 01:15 UTC on the 3rd is 1:15 PM that day.
  expect(within(section).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Wed, Jun 2", "Thu, Jun 3"]);
  expect(lines[0]).toContain("Saved before the timeline");
  expect(lines[0]).not.toMatch(/AM|PM/);
  expect(lines[1]).toContain("Wed, Jun 2");
  expect(note("Hotel ref ABC123")).toHaveTextContent("Theo9:00 AM");
  expect(note("I'll bring the adapters")).toHaveTextContent("Max8:30 PM");
  expect(note("Seat 14C")).toHaveTextContent("Theo1:15 PM");
  expect((await shownNotes()).map((n) => n.textContent)).toEqual([
    expect.stringContaining("Saved before the timeline"),
    expect.stringContaining("Hotel ref ABC123"),
    expect.stringContaining("I'll bring the adapters"),
    expect.stringContaining("Seat 14C"),
  ]);
});

test("a note's first line is its title, in bold", async () => {
  fakeApi({ notes: [theos("a", "Eurostar tickets\nCoach 7, seats 41 and 42", "2027-06-01T09:00:00Z")] });
  await openTab("Home");
  await notesSection();

  expect(screen.getByText("Eurostar tickets").tagName).toBe("STRONG");
  expect(note("Eurostar tickets")).toHaveTextContent("Coach 7, seats 41 and 42");
});

test("a long note folds, with Show more", async () => {
  const rest = "Leaves St Pancras at 8:31 and gets to Paris at 11:47. ".repeat(6).trim();
  fakeApi({ notes: [theos("a", `Eurostar tickets\n${rest}`, "2027-06-01T09:00:00Z")] });
  await openTab("Home");
  await notesSection();

  expect(note("Eurostar tickets")).not.toHaveTextContent(rest);
  fireEvent.click(within(note("Eurostar tickets")).getByRole("button", { name: "Show more" }));
  expect(note("Eurostar tickets")).toHaveTextContent(rest);
  fireEvent.click(within(note("Eurostar tickets")).getByRole("button", { name: "Show less" }));
  expect(note("Eurostar tickets")).not.toHaveTextContent(rest);
});

test("only the 5 most recent notes show, until the earlier ones are asked for", async () => {
  const seven = Array.from({ length: 7 }, (_, i) => others(`n${i}`, "Max", `Note number ${i + 1}`, `2027-06-01T0${i}:00:00Z`));
  fakeApi({ notes: seven });
  await openTab("Home");
  await notesSection();

  expect((await shownNotes()).map((n) => within(n).getByText(/Note number/).textContent)).toEqual([
    "Note number 3",
    "Note number 4",
    "Note number 5",
    "Note number 6",
    "Note number 7",
  ]);
  fireEvent.click(within(await notesSection()).getByRole("button", { name: "Show 2 earlier notes" }));

  expect(await shownNotes()).toHaveLength(7);
  expect(within(await notesSection()).queryByRole("button", { name: /earlier notes/ })).not.toBeInTheDocument();
});

test("your own Private notes are marked as only yours", async () => {
  fakeApi({ notes: [theos("a", "My passport number", "2027-06-01T09:00:00Z"), theos("b", "Meet at 8", "2027-06-01T10:00:00Z", true)] });
  await openTab("Home");
  await notesSection();

  expect(note("My passport number")).toHaveTextContent("Private, only you");
  expect(note("Meet at 8")).not.toHaveTextContent("Private");
});

test("adding a note puts it at the bottom, Private unless shared with the Trip", async () => {
  const { stored } = fakeApi({ notes: [others("a", "Max", "I'll bring the adapters", "2027-06-01T09:00:00Z")] });
  await openTab("Home");
  const section = await notesSection();

  expect(within(section).getByRole("textbox", { name: "Add a note" })).toHaveAttribute("placeholder", "First line is the title");
  expect(within(section).getByRole("checkbox", { name: "Share it with the Trip" })).not.toBeChecked();
  fireEvent.change(within(section).getByRole("textbox", { name: "Add a note" }), { target: { value: "Booking ref ABC123" } });
  fireEvent.click(within(section).getByRole("button", { name: "Add" }));

  await waitFor(async () => expect((await shownNotes()).at(-1)).toHaveTextContent("Booking ref ABC123"));
  expect(note("Booking ref ABC123")).toHaveTextContent("Private, only you");
  expect(stored().at(-1)).toMatchObject({ text: "Booking ref ABC123", shared: false, authorId: "theo" });
  expect(within(section).getByRole("textbox", { name: "Add a note" })).toHaveValue("");
});

test("a note added with Share it with the Trip ticked is Shared", async () => {
  const { stored } = fakeApi();
  await openTab("Home");
  const section = await notesSection();

  fireEvent.change(within(section).getByRole("textbox", { name: "Add a note" }), { target: { value: "Meet at the lobby at 8" } });
  fireEvent.click(within(section).getByRole("checkbox", { name: "Share it with the Trip" }));
  fireEvent.click(within(section).getByRole("button", { name: "Add" }));

  await waitFor(() => expect(stored()).toEqual([expect.objectContaining({ text: "Meet at the lobby at 8", shared: true })]));
  await screen.findByText("Meet at the lobby at 8");
  expect(note("Meet at the lobby at 8")).not.toHaveTextContent("Private");
  expect(within(section).getByRole("checkbox", { name: "Share it with the Trip" })).not.toBeChecked();
});

test("there's nothing to add until something is typed", async () => {
  fakeApi();
  await openTab("Home");
  const section = await notesSection();

  expect(within(section).getByRole("button", { name: "Add" })).toBeDisabled();
  fireEvent.change(within(section).getByRole("textbox", { name: "Add a note" }), { target: { value: "   " } });
  expect(within(section).getByRole("button", { name: "Add" })).toBeDisabled();
});

test("editing a note keeps its place", async () => {
  const { stored } = fakeApi({
    notes: [theos("a", "Hotel ref ABC123", "2027-06-01T09:00:00Z"), others("b", "Max", "I'll bring the adapters", "2027-06-01T10:00:00Z")],
  });
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Hotel ref ABC123")).getByRole("button", { name: "Edit" }));
  const edited = within(await notesSection()).getByRole("textbox", { name: "Note" });
  expect(edited).toHaveValue("Hotel ref ABC123");
  fireEvent.change(edited, { target: { value: "Hotel ref ABC124" } });
  fireEvent.click(within(await notesSection()).getByRole("button", { name: "Save" }));

  await waitFor(async () => expect((await shownNotes())[0]).toHaveTextContent("Hotel ref ABC124"));
  expect((await shownNotes())[1]).toHaveTextContent("I'll bring the adapters");
  expect(stored()[0]).toEqual(theos("a", "Hotel ref ABC124", "2027-06-01T09:00:00Z"));
});

test("you switch your own note between Private and Shared", async () => {
  const { stored } = fakeApi({ notes: [theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z")] });
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Share it" }));

  await waitFor(() => expect(note("Meet at the lobby at 8")).not.toHaveTextContent("Private"));
  expect(stored()[0].shared).toBe(true);
  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Make it private" }));
  await waitFor(() => expect(note("Meet at the lobby at 8")).toHaveTextContent("Private, only you"));
  expect(stored()[0].shared).toBe(false);
});

test("while a note is switching between Private and Shared, it can't be edited", async () => {
  const { api } = fakeApi({ notes: [theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z")] });
  const letGo = api.hold("notes.edit");
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Share it" }));

  expect(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Edit" })).toBeDisabled();
  letGo();
  await waitFor(() => expect(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Edit" })).toBeEnabled());
});

test("you delete one of your own notes after saying you're sure, and the others stay", async () => {
  const { stored } = fakeApi({ notes: [theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z"), theos("b", "Bring the adapter", "2027-06-01T10:00:00Z")] });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Delete" }));

  expect(confirm).toHaveBeenCalledWith("Delete your note “Meet at the lobby at 8”?");
  await waitFor(() => expect(screen.queryByText("Meet at the lobby at 8")).not.toBeInTheDocument());
  expect(screen.getByText("Bring the adapter")).toBeInTheDocument();
  expect(stored().map((n) => n.id)).toEqual(["b"]);
});

test("saying no keeps the note", async () => {
  const { stored } = fakeApi({ notes: [theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z")] });
  vi.stubGlobal("confirm", vi.fn(() => false));
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Delete" }));

  expect(screen.getByText("Meet at the lobby at 8")).toBeInTheDocument();
  expect(stored().map((n) => n.id)).toEqual(["a"]);
});

test("deleting a note that's already gone takes it off the timeline", async () => {
  fakeApi({ notes: [theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z")], deleteFails: new NotFound("already gone") });
  vi.stubGlobal("confirm", vi.fn(() => true));
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Delete" }));

  await waitFor(() => expect(screen.queryByText("Meet at the lobby at 8")).not.toBeInTheDocument());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a delete that fails says so, and keeps the note", async () => {
  fakeApi({ notes: [theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z")], deleteFails: new Error("boom") });
  vi.stubGlobal("confirm", vi.fn(() => true));
  await openTab("Home");
  await notesSection();

  fireEvent.click(within(note("Meet at the lobby at 8")).getByRole("button", { name: "Delete" }));

  expect(await within(await notesSection()).findByRole("alert")).toHaveTextContent("That didn't delete. Try again.");
  expect(screen.getByText("Meet at the lobby at 8")).toBeInTheDocument();
});

test("someone else's notes have no Edit, Share or Delete", async () => {
  fakeApi({ notes: [others("a", "Max", "I'll bring the adapters", "2027-06-01T09:00:00Z")] });
  await openTab("Home");
  await notesSection();

  expect(within(note("I'll bring the adapters")).queryByRole("button")).not.toBeInTheDocument();
});

test("the Conductor can delete someone else's Shared note, but never edit it", async () => {
  const { stored } = fakeApi({ isConductor: true, notes: [others("a", "Max", "I'll bring the adapters", "2027-06-01T09:00:00Z", true)] });
  vi.stubGlobal("confirm", vi.fn(() => true));
  await openTab("Home");
  await notesSection();

  expect(within(note("I'll bring the adapters")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Delete"]);
  fireEvent.click(within(note("I'll bring the adapters")).getByRole("button", { name: "Delete Max's note" }));

  await waitFor(() => expect(screen.queryByText("I'll bring the adapters")).not.toBeInTheDocument());
  expect(stored()).toEqual([]);
});

test("in a preview or once deactivated, notes are read-only and there's nothing to add", async () => {
  fakeApi({
    canWrite: false,
    notes: [{ ...theos("a", "Meet at the lobby at 8", "2027-06-01T09:00:00Z", true), canEdit: false, canDelete: false }],
  });
  await openTab("Home");
  const section = await notesSection();

  expect(within(section).getByText("Meet at the lobby at 8")).toBeInTheDocument();
  expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
});

test("with no notes yet, the timeline says so", async () => {
  fakeApi({ canWrite: false });
  await openTab("Home");

  expect(await notesSection()).toHaveTextContent("No notes on the Trip yet.");
});
