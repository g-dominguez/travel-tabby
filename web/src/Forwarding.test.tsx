import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { memoryTripApi } from "./test/memoryTripApi";
import { renderTrip } from "./test/renderTrip";
import { openTab } from "./testing";

/*
 * A Trip's Forwarding Address on the Conductor's Trip tab (ADR 0007): turning forwarding
 * on, copying the address, replacing it and turning it off. Travelers never see it.
 */

const FIRST = "trip-k7m2xq9a@in.travel-tabby.com";

/** One Trip, as its Conductor (or a Traveler) sees it, with the Forwarding Address the API would keep. */
function fakeApi({ isConductor = true, receivesEmail = true, address = null as string | null } = {}) {
  const trip = {
    id: "europe",
    name: "Europe 2027",
    startDate: "2027-06-01",
    endDate: "2027-06-15",
    currency: "USD",
    howToPay: "Venmo @olivia",
    roster: [{ id: "t0", name: "Olivia" }, { id: "t1", name: "Theo" }],
    viewer: { isConductor, travelerId: isConductor ? "olivia" : "theo", canWrite: true },
    ...(isConductor && {
      travelers: [
        { id: "t0", name: "Olivia", email: "olivia@example.com", isConductor: true, active: true, signIn: "signedIn" as const },
        { id: "t1", name: "Theo", email: "theo@example.com", isConductor: false, active: true, signIn: "notSignedIn" as const },
      ],
    }),
  };
  const api = memoryTripApi({
    trips: [{ trip, forwarding: { address, receivesEmail }, derived: { balance: { totalShares: 0, totalRepaid: 0, conductorShares: 0, conductorRepaid: 0, balance: 0, howToPay: "", repayments: [] } } }],
  });
  renderTrip(api);
  return { api, stored: api.records("europe") };
}

function forwardingCard() {
  return screen.findByRole("region", { name: "Email forwarding" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the Conductor turns forwarding on and sees the Trip's address", async () => {
  const { stored } = fakeApi();
  await openTab("Trip");

  fireEvent.click(within(await forwardingCard()).getByRole("button", { name: "Turn on email forwarding" }));

  const card = await forwardingCard();
  await waitFor(() => expect(stored.forwarding.address).not.toBeNull());
  expect(await within(card).findByText(stored.forwarding.address!)).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "Copy" })).toBeInTheDocument();
  expect(within(card).queryByText(/doesn't receive email/)).not.toBeInTheDocument();
});

test("the address can be copied", async () => {
  fakeApi({ address: FIRST });
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  await openTab("Trip");

  fireEvent.click(within(await forwardingCard()).getByRole("button", { name: "Copy" }));

  expect(writeText).toHaveBeenCalledWith(FIRST);
  expect(await within(await forwardingCard()).findByText("Copied")).toBeInTheDocument();
});

test("a new address replaces the old one once the Conductor confirms", async () => {
  const { stored } = fakeApi({ address: FIRST });
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  await openTab("Trip");
  const card = await forwardingCard();
  await within(card).findByText(FIRST);

  fireEvent.click(within(card).getByRole("button", { name: "New address" }));

  expect(confirm).toHaveBeenCalledOnce();
  await waitFor(() => expect(stored.forwarding.address).not.toBe(FIRST));
  expect(await within(card).findByText(stored.forwarding.address!)).toBeInTheDocument();
  expect(within(card).queryByText(FIRST)).not.toBeInTheDocument();
});

test("turning forwarding off, once confirmed, leaves the Trip with no address", async () => {
  const { stored } = fakeApi({ address: FIRST });
  vi.stubGlobal("confirm", vi.fn(() => true));
  await openTab("Trip");
  const card = await forwardingCard();
  await within(card).findByText(FIRST);

  fireEvent.click(within(card).getByRole("button", { name: "Turn off" }));

  expect(await within(card).findByRole("button", { name: "Turn on email forwarding" })).toBeInTheDocument();
  expect(within(card).queryByText(FIRST)).not.toBeInTheDocument();
  expect(stored.forwarding.address).toBeNull();
});

test("cancelling keeps the address and sends nothing", async () => {
  const { stored } = fakeApi({ address: FIRST });
  vi.stubGlobal("confirm", vi.fn(() => false));
  await openTab("Trip");
  const card = await forwardingCard();
  await within(card).findByText(FIRST);

  fireEvent.click(within(card).getByRole("button", { name: "New address" }));
  fireEvent.click(within(card).getByRole("button", { name: "Turn off" }));

  expect(within(card).getByText(FIRST)).toBeInTheDocument();
  expect(stored.forwarding.address).toBe(FIRST);
});

test("on the demo, the address says it doesn't receive email", async () => {
  fakeApi({ address: FIRST, receivesEmail: false });
  await openTab("Trip");

  expect(await within(await forwardingCard()).findByText(/doesn't receive email/)).toBeInTheDocument();
});

test("a Traveler sees no forwarding, and the app never asks for it", async () => {
  const { api } = fakeApi({ isConductor: false });
  // Travelers have no Trip tab, so wait for Home instead.
  await screen.findByRole("region", { name: "Overview" });
  // On any tab, shown or not.
  expect(screen.queryByRole("region", { name: "Email forwarding", hidden: true })).not.toBeInTheDocument();
  await waitFor(() => expect(api.calls.map((c) => c.name)).not.toContain("getForwarding"));
});
