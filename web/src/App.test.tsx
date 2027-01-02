import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

const CONFIG = { region: "us-east-1", userPoolId: "us-east-1_test", userPoolClientId: "client-1" };
const COGNITO = "https://cognito-idp.us-east-1.amazonaws.com/";
const OWNER = "owner@example.com";
const CODE = "123456";
const DEMO_USERS = {
  conductor: "conductor@demo.example.com",
  traveler: "traveler@demo.example.com",
  secondTraveler: "traveler2@demo.example.com",
};

/** A JWT with only an expiry: the app reads `exp` and nothing else. */
function idToken(secondsFromNow: number, label = "id") {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsFromNow, label }));
  return `header.${payload}.signature`;
}

type Call = { url: string; target?: string; body?: any; authorization?: string };

/** Stands in for Cognito, /config.json and our API, and records every call. */
function fakeBackend({ refreshWorks = true, demo = false } = {}) {
  const calls: Call[] = [];
  let issued = idToken(3600, "first");
  let signedInAs = OWNER;
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const target = headers["x-amz-target"]?.split(".").pop();
    calls.push({ url, target, body, authorization: headers.authorization });

    if (url === "/config.json") return Response.json(demo ? { ...CONFIG, demoUsers: DEMO_USERS } : CONFIG);
    if (url === COGNITO) {
      const error = (type: string) => Response.json({ __type: type, message: type }, { status: 400 });
      switch (target) {
        case "InitiateAuth":
          if (body.AuthFlow === "REFRESH_TOKEN_AUTH") {
            if (!refreshWorks) return error("NotAuthorizedException");
            issued = idToken(3600, "refreshed");
            return Response.json({ AuthenticationResult: { IdToken: issued } });
          }
          if (body.AuthFlow === "CUSTOM_AUTH") {
            // Like the demo stage: only the demo users get the custom challenge.
            if (!demo || !Object.values(DEMO_USERS).includes(body.AuthParameters.USERNAME)) {
              return error("NotAuthorizedException");
            }
            return Response.json({
              ChallengeName: "CUSTOM_CHALLENGE",
              Session: `custom-for-${body.AuthParameters.USERNAME}`,
            });
          }
          // Like Cognito: a challenge comes back whether or not the user exists.
          return Response.json({
            ChallengeName: body.AuthParameters.USERNAME === OWNER ? "EMAIL_OTP" : "PASSWORD",
            Session: `session-for-${body.AuthParameters.USERNAME}`,
          });
        case "RespondToAuthChallenge":
          if (body.ChallengeName === "CUSTOM_CHALLENGE") {
            if (body.Session !== `custom-for-${body.ChallengeResponses.USERNAME}` || !body.ChallengeResponses.ANSWER) {
              return error("NotAuthorizedException");
            }
            signedInAs = body.ChallengeResponses.USERNAME;
            return Response.json({ AuthenticationResult: { IdToken: issued, RefreshToken: "refresh-1" } });
          }
          if (body.Session !== `session-for-${OWNER}` || body.ChallengeResponses.EMAIL_OTP_CODE !== CODE) {
            return error("CodeMismatchException");
          }
          return Response.json({ AuthenticationResult: { IdToken: issued, RefreshToken: "refresh-1" } });
        case "RevokeToken":
          return Response.json({});
      }
    }
    if (headers.authorization !== `Bearer ${issued}`) return Response.json({ message: "Unauthorized" }, { status: 401 });
    if (url === "/api/me") {
      return Response.json({ email: signedInAs, isConductor: signedInAs === DEMO_USERS.conductor || !demo });
    }
    if (url === "/api/trips") return Response.json({ trips: [] });
    return Response.json({ error: "not found" }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return { calls };
}

async function requestCode(email: string) {
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in code" }));
  return screen.findByText(/we've emailed it a sign-in code/);
}

async function enterCode(code: string) {
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

async function signIn() {
  await requestCode(OWNER);
  await enterCode(CODE);
  await screen.findByText("No Trips yet.");
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Move the clock forward (only Date: Testing Library's waiting still uses real timers). */
function hoursLater(hours: number) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + hours * 3600 * 1000);
}

test("the owner signs in with an emailed code and sees no Trips yet", async () => {
  const { calls } = fakeBackend();
  render(<App />);

  await signIn();

  expect(screen.getByText(`Signed in as ${OWNER}`)).toBeInTheDocument();
  const initiate = calls.find((c) => c.target === "InitiateAuth")!;
  expect(initiate.body).toMatchObject({
    AuthFlow: "USER_AUTH",
    ClientId: "client-1",
    AuthParameters: { USERNAME: OWNER, PREFERRED_CHALLENGE: "EMAIL_OTP" },
  });
  expect(calls.filter((c) => c.url.startsWith("/api/")).every((c) => c.authorization?.startsWith("Bearer "))).toBe(
    true,
  );
});

test("an unknown email gets the same answer as a known one", async () => {
  fakeBackend();
  const { unmount } = render(<App />);
  const known = (await requestCode(OWNER)).textContent!.replace(OWNER, "<email>");
  unmount();

  render(<App />);
  const unknown = (await requestCode("stranger@example.com")).textContent!.replace("stranger@example.com", "<email>");

  expect(unknown).toBe(known);
  await enterCode(CODE);
  expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't work.");
});

test("a wrong code doesn't sign in", async () => {
  fakeBackend();
  render(<App />);
  await requestCode(OWNER);

  await enterCode("000000");

  expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't work.");
  expect(screen.queryByText("No Trips yet.")).not.toBeInTheDocument();
});

test("a signed-in person stays signed in after the browser restarts", async () => {
  fakeBackend();
  const { unmount } = render(<App />);
  await signIn();
  unmount();

  render(<App />);

  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
  expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
});

test("signing out, once confirmed, forgets the session and revokes it at Cognito", async () => {
  const { calls } = fakeBackend();
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  const { unmount } = render(<App />);
  await signIn();

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  expect(confirm).toHaveBeenCalledOnce();

  expect(await screen.findByLabelText("Email")).toBeInTheDocument();
  expect(calls.find((c) => c.target === "RevokeToken")?.body).toEqual({ Token: "refresh-1", ClientId: "client-1" });
  unmount();
  render(<App />);
  expect(await screen.findByLabelText("Email")).toBeInTheDocument();
});

test("cancelling sign out keeps the person signed in, and tells Cognito nothing", async () => {
  const { calls } = fakeBackend();
  vi.stubGlobal("confirm", vi.fn(() => false));
  const { unmount } = render(<App />);
  await signIn();

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  expect(screen.getByText("No Trips yet.")).toBeInTheDocument();
  expect(calls.some((c) => c.target === "RevokeToken")).toBe(false);
  unmount();
  render(<App />);
  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
});

test("an expired ID token is refreshed before calling the API", async () => {
  const backend = fakeBackend();
  const { unmount } = render(<App />);
  await signIn();
  unmount();
  hoursLater(2); // the stored ID token lasts one hour

  render(<App />);

  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
  expect(backend.calls.some((c) => c.body?.AuthFlow === "REFRESH_TOKEN_AUTH")).toBe(true);
});

test("when the session can't be refreshed any more, the person is asked to sign in again", async () => {
  fakeBackend({ refreshWorks: false });
  const { unmount } = render(<App />);
  await signIn();
  unmount();
  hoursLater(2);

  render(<App />);

  expect(await screen.findByLabelText("Email")).toBeInTheDocument();
});

test("says so when the app's settings can't be loaded", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("network down"))));

  render(<App />);

  expect(await screen.findByText("Travel Tabby isn't reachable right now.")).toBeInTheDocument();
});

test("the demo stage offers 'Try as' buttons that sign in without an email code", async () => {
  const { calls } = fakeBackend({ demo: true });
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Try as Conductor" }));

  expect(await screen.findByText("No Trips yet.")).toBeInTheDocument();
  expect(screen.getByText(`Signed in as ${DEMO_USERS.conductor}`)).toBeInTheDocument();
  const initiate = calls.find((c) => c.target === "InitiateAuth")!;
  expect(initiate.body).toEqual({
    AuthFlow: "CUSTOM_AUTH",
    ClientId: "client-1",
    AuthParameters: { USERNAME: DEMO_USERS.conductor },
  });
});

test("'Try as Traveler' signs in as the demo Traveler", async () => {
  fakeBackend({ demo: true });
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Try as Traveler" }));

  expect(await screen.findByText(`Signed in as ${DEMO_USERS.traveler}`)).toBeInTheDocument();
});

test("'Try as another Traveler' signs in as the second demo Traveler", async () => {
  fakeBackend({ demo: true });
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Try as another Traveler" }));

  expect(await screen.findByText(`Signed in as ${DEMO_USERS.secondTraveler}`)).toBeInTheDocument();
});

test("the demo stage offers no emailed code: the demo pool can't send one", async () => {
  fakeBackend({ demo: true });
  render(<App />);

  await screen.findByRole("button", { name: "Try as Conductor" });

  expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Email me a sign-in code" })).not.toBeInTheDocument();
});

test("without demo users (prod) there are no 'Try as' buttons", async () => {
  fakeBackend();
  render(<App />);

  await screen.findByLabelText("Email");

  expect(screen.queryByRole("button", { name: /Try as/ })).not.toBeInTheDocument();
});

test("says so when a 'Try as' sign-in fails", async () => {
  const { calls } = fakeBackend({ demo: true });
  render(<App />);
  const button = await screen.findByRole("button", { name: "Try as Traveler" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push({ url });
      return Response.json({ __type: "NotAuthorizedException", message: "no" }, { status: 400 });
    }),
  );

  fireEvent.click(button);

  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't sign in to the demo right now.");
});
