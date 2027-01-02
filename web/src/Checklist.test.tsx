import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { type FnName, memoryTripApi } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import { openTab } from "./testing";
import { Refused } from "./tripApi";

/*
 * Each Traveler's own Checklist, on their Home (ADR 0009): they add, edit, tick, untick and
 * delete their own items, each Private or Shared, and read everyone else's Shared items below,
 * read-only, with the author's name and whether they've ticked it. What anyone may see or do
 * is the API's decision; the screen shows what it's told.
 */

type Item = { id: string; text: string; shared: boolean; ticked: boolean };
type SharedItem = { id: string; authorId: string; authorName: string; text: string; ticked: boolean; canDelete: boolean };
type GroupItem = { id: string; text: string; ticked: boolean; travelers?: { id: string; name: string; ticked: boolean }[] };

/** One Trip as Theo (or Olivia, the Conductor), with the Checklist the API would keep, on its Home tab. */
function fakeApi({
  isConductor = false,
  canWrite = true,
  mine = [] as Item[],
  shared = [] as SharedItem[],
  groupItems = [] as GroupItem[],
  /** A write the API turns down with this reason. */
  refuse = null as { write: FnName; reason: string } | null,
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
        notes: { you: { id: you, canWrite } },
        checklist: { you: { id: you, canWrite, canManageGroupItems: canWrite && isConductor }, mine, shared },
        groupItems,
        derived: { balance: { totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] } },
      },
    ],
  });
  if (refuse) api.fail(refuse.write, new Refused(refuse.reason));
  renderTrip(api);
  return api.records("europe");
}

function yourChecklist() {
  return screen.findByRole("region", { name: "Your checklist" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a Traveler adds an item to their Checklist, Private unless they share it", async () => {
  const stored = fakeApi();
  await openTab("Home");

  const card = await yourChecklist();
  fireEvent.change(within(card).getByRole("textbox", { name: "New item" }), { target: { value: "Bring a UK plug adapter" } });
  expect(within(card).getByRole("checkbox", { name: "Share with everyone on the Trip" })).not.toBeChecked();
  fireEvent.click(within(card).getByRole("button", { name: "Add" }));

  const item = await within(card).findByRole("checkbox", { name: "Bring a UK plug adapter" });
  expect(item).not.toBeChecked();
  expect(within(card).getByRole("listitem")).toHaveTextContent("Private");
  expect(within(card).getByRole("textbox", { name: "New item" })).toHaveValue("");
  expect(stored.checklist.mine).toEqual([expect.objectContaining({ text: "Bring a UK plug adapter", shared: false, ticked: false })]);
});

const ADAPTER: Item = { id: "adapter", text: "Bring a UK plug adapter", shared: false, ticked: false };

test("a Traveler ticks and unticks their own item", async () => {
  const stored = fakeApi({ mine: [ADAPTER] });
  await openTab("Home");

  fireEvent.click(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" }));

  await waitFor(async () => expect(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" })).toBeChecked());
  expect(stored.checklist.mine).toEqual([{ ...ADAPTER, ticked: true }]);
  fireEvent.click(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" }));
  await waitFor(async () => expect(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" })).not.toBeChecked());
  expect(stored.checklist.mine).toEqual([ADAPTER]);
});

test("a Traveler edits their item's text and shares it", async () => {
  const stored = fakeApi({ mine: [{ ...ADAPTER, text: "Bring a plug adapter", ticked: true }] });
  await openTab("Home");

  fireEvent.click(within(await yourChecklist()).getByRole("button", { name: "Edit Bring a plug adapter" }));
  const card = await yourChecklist();
  fireEvent.change(within(card).getByRole("textbox", { name: "Item" }), { target: { value: "Bring a UK plug adapter" } });
  fireEvent.click(within(card).getByRole("checkbox", { name: "Shared with everyone on the Trip" }));
  fireEvent.click(within(card).getByRole("button", { name: "Save" }));

  const item = await within(card).findByRole("checkbox", { name: "Bring a UK plug adapter" });
  expect(item).toBeChecked();
  expect(within(card).getByRole("listitem")).toHaveTextContent("Shared");
  expect(stored.checklist.mine).toEqual([{ id: "adapter", text: "Bring a UK plug adapter", shared: true, ticked: true }]);
});

test("a Traveler deletes their own item", async () => {
  const stored = fakeApi({ mine: [ADAPTER] });
  await openTab("Home");

  fireEvent.click(within(await yourChecklist()).getByRole("button", { name: "Delete Bring a UK plug adapter" }));

  await waitFor(() => expect(screen.queryByText("Bring a UK plug adapter")).not.toBeInTheDocument());
  expect(stored.checklist.mine).toEqual([]);
});

const MAXS_ITEM: SharedItem = { id: "sunscreen", authorId: "max", authorName: "Max", text: "Pack sunscreen", ticked: true, canDelete: false };

function sharedByOthers() {
  return within(screen.getByRole("region", { name: "Your checklist" })).findByRole("region", { name: "Shared by others" });
}

test("everyone reads the others' Shared items with the author and whether they've ticked it, and can't tick or change them", async () => {
  fakeApi({ shared: [MAXS_ITEM, { ...MAXS_ITEM, id: "towel", text: "Bring a towel", ticked: false }] });
  await openTab("Home");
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
  const stored = fakeApi({ isConductor: true, shared: [{ ...MAXS_ITEM, canDelete: true }] });
  vi.stubGlobal("confirm", vi.fn(() => true));
  await openTab("Home");
  await yourChecklist();

  const list = await sharedByOthers();
  expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["Delete"]);
  fireEvent.click(within(list).getByRole("button", { name: "Delete Max's item: Pack sunscreen" }));

  await waitFor(() => expect(screen.queryByText("Pack sunscreen")).not.toBeInTheDocument());
  expect(stored.checklist.shared).toEqual([]);
});

test("with nothing shared by others, there's no list of them", async () => {
  fakeApi({ mine: [ADAPTER] });
  await openTab("Home");

  await within(await yourChecklist()).findByText("Bring a UK plug adapter");
  expect(within(await yourChecklist()).queryByRole("region", { name: "Shared by others" })).not.toBeInTheDocument();
});

test("in a preview or once deactivated, the Checklist is shown read-only", async () => {
  fakeApi({ canWrite: false, mine: [{ ...ADAPTER, ticked: true }] });
  await openTab("Home");

  const card = await yourChecklist();
  const item = await within(card).findByRole("checkbox", { name: "Bring a UK plug adapter" });
  expect(item).toBeChecked();
  expect(item).toBeDisabled();
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
});

test("with nothing on the list and no way to add, it says so", async () => {
  fakeApi({ canWrite: false });
  await openTab("Home");

  expect(await yourChecklist()).toHaveTextContent("Nothing on this checklist.");
});

test("a refused change says why, and leaves the item as it was", async () => {
  const stored = fakeApi({ mine: [ADAPTER], refuse: { write: "changeChecklistItem", reason: "a deactivated Traveler can't change anything" } });
  await openTab("Home");

  fireEvent.click(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" }));

  expect(await within(await yourChecklist()).findByRole("alert")).toHaveTextContent("a deactivated Traveler can't change anything");
  expect(within(await yourChecklist()).getByRole("checkbox", { name: "Bring a UK plug adapter" })).not.toBeChecked();
  expect(stored.checklist.mine).toEqual([ADAPTER]);
});

const PASSPORT: GroupItem = { id: "passport", text: "Passport valid 6+ months", ticked: false };

function groupItemsList() {
  return within(screen.getByRole("region", { name: "Your checklist" })).findByRole("list", { name: "Group Items" });
}

test("a Traveler finds each Group Item on their Checklist, marked as one, and ticks and unticks their own copy", async () => {
  const stored = fakeApi({ groupItems: [PASSPORT] });
  await openTab("Home");
  await yourChecklist();

  const list = await groupItemsList();
  expect(within(list).getByRole("listitem")).toHaveTextContent("Group Item");
  fireEvent.click(within(list).getByRole("checkbox", { name: "Passport valid 6+ months" }));

  await waitFor(async () => expect(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" })).toBeChecked());
  expect(stored.groupItems).toEqual([{ ...PASSPORT, ticked: true }]);
  fireEvent.click(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" }));
  await waitFor(async () => expect(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" })).not.toBeChecked());
  expect(within(await groupItemsList()).queryByRole("button")).not.toBeInTheDocument();
});

test("a Traveler who can't write sees their tick on a Group Item but can't change it", async () => {
  fakeApi({ canWrite: false, groupItems: [{ ...PASSPORT, ticked: true }] });
  await openTab("Home");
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
  await openTab("Home");
  await yourChecklist();

  const [passport, insurance] = within(await groupItemsList()).getAllByRole("listitem");
  expect(passport).toHaveTextContent("2 of 4: Ana and Ben not yet");
  expect(insurance).toHaveTextContent("All 4 done");
});

test("when the Conductor ticks a Group Item, their own name comes off who hasn't", async () => {
  fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, travelers: [...EVERYONE.slice(0, 3), { id: "olivia", name: "Olivia", ticked: false }] }] });
  await openTab("Home");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" }));

  await waitFor(async () => expect(within(await groupItemsList()).getByRole("listitem")).toHaveTextContent("2 of 4: Ana and Ben not yet"));
});

test("the Conductor adds a Group Item for everyone", async () => {
  const stored = fakeApi({ isConductor: true });
  await openTab("Home");

  const card = await yourChecklist();
  fireEvent.change(within(card).getByRole("textbox", { name: "New Group Item" }), { target: { value: "Passport valid 6+ months" } });
  fireEvent.click(within(card).getByRole("button", { name: "Add for everyone" }));

  expect(await within(await groupItemsList()).findByRole("checkbox", { name: "Passport valid 6+ months" })).not.toBeChecked();
  expect(within(card).getByRole("textbox", { name: "New Group Item" })).toHaveValue("");
  expect(stored.groupItems).toEqual([expect.objectContaining({ text: "Passport valid 6+ months", ticked: false })]);
});

test("the Conductor edits a Group Item's text", async () => {
  const stored = fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, text: "Pasport valid", travelers: EVERYONE }] });
  await openTab("Home");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("button", { name: "Edit Group Item: Pasport valid" }));
  const list = await groupItemsList();
  fireEvent.change(within(list).getByRole("textbox", { name: "Group Item" }), { target: { value: "Passport valid 6+ months" } });
  fireEvent.click(within(list).getByRole("button", { name: "Save" }));

  expect(await within(list).findByRole("checkbox", { name: "Passport valid 6+ months" })).toBeInTheDocument();
  expect(stored.groupItems).toEqual([{ ...PASSPORT, travelers: EVERYONE }]);
});

test("the Conductor deletes a Group Item after a warning that it goes for everyone", async () => {
  const stored = fakeApi({ isConductor: true, groupItems: [{ ...PASSPORT, travelers: EVERYONE }] });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  await openTab("Home");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("button", { name: "Delete Group Item: Passport valid 6+ months" }));

  await waitFor(() => expect(screen.queryByText("Passport valid 6+ months")).not.toBeInTheDocument());
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("everyone's checklist"));
  expect(stored.groupItems).toEqual([]);
});

test("a Traveler isn't offered a way to add Group Items", async () => {
  fakeApi();
  await openTab("Home");

  expect(within(await yourChecklist()).queryByRole("textbox", { name: "New Group Item" })).not.toBeInTheDocument();
});

test("a refused tick says why, and leaves the Group Item as it was", async () => {
  const stored = fakeApi({ groupItems: [PASSPORT], refuse: { write: "tickGroupItem", reason: "a deactivated Traveler can't change anything" } });
  await openTab("Home");
  await yourChecklist();

  fireEvent.click(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" }));

  expect(await within(await yourChecklist()).findByRole("alert")).toHaveTextContent("a deactivated Traveler can't change anything");
  expect(within(await groupItemsList()).getByRole("checkbox", { name: "Passport valid 6+ months" })).not.toBeChecked();
  expect(stored.groupItems).toEqual([PASSPORT]);
});
