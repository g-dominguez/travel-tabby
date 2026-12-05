import { render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";

afterEach(() => vi.unstubAllGlobals());

function stubHealth(response: Response | Error) {
  const fetch = vi.fn(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("shows the stage when the API is healthy", async () => {
  const fetch = stubHealth(Response.json({ status: "ok", stage: "prod", table: "ACTIVE" }));

  render(<App />);

  expect(await screen.findByText("API ok · prod · table ACTIVE")).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith("/api/health");
});

test("says so when the API answers with an error", async () => {
  stubHealth(Response.json({ status: "error" }, { status: 503 }));

  render(<App />);

  expect(await screen.findByText("The API isn't reachable right now.")).toBeInTheDocument();
});

test("says so when the API can't be reached at all", async () => {
  stubHealth(new TypeError("network down"));

  render(<App />);

  expect(await screen.findByText("The API isn't reachable right now.")).toBeInTheDocument();
});
