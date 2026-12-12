import { fireEvent, screen, within } from "@testing-library/react";

/** Opens one of the bottom tabs ("Expenses", "Trip"…), once the Trip has loaded. For tests only. */
export async function openTab(name: string) {
  const tabs = await screen.findByRole("navigation", { name: "Screens" });
  fireEvent.click(within(tabs).getByRole("button", { name }));
}
