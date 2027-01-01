import { useCallback, useEffect, useState } from "react";
import { type Auth, type AuthConfig, createAuth } from "./auth";
import { Home } from "./Home";
import { Content, Shell } from "./Shell";
import { SignIn } from "./SignIn";
import { Loading, Problem } from "./ui";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; auth: Auth; scoutApiUrl?: string; scoutDemo: boolean; signedIn: boolean };

/** Loads this stage's sign-in settings (written to /config.json at deploy), then signs in or shows home. */
export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    fetch("/config.json")
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((config: AuthConfig) => {
        const auth = createAuth(config);
        // Nothing on the demo calls Scout (ADR 0011): its config shouldn't name Scout, and is ignored if it does.
        // The demo can show a sample Scout instead, reading made-up Briefs bundled with the app (#137).
        const scoutApiUrl = config.demoUsers ? undefined : config.scoutApiUrl;
        const scoutDemo = Boolean(config.demoUsers && config.scoutDemo);
        setState({ kind: "ready", auth, scoutApiUrl, scoutDemo, signedIn: auth.isSignedIn() });
      })
      .catch(() => setState({ kind: "error" }));
  }, []);

  const setSignedIn = useCallback(
    (signedIn: boolean) => setState((s) => (s.kind === "ready" ? { ...s, signedIn } : s)),
    [],
  );
  const onSignedIn = useCallback(() => setSignedIn(true), [setSignedIn]);
  const onSignedOut = useCallback(() => setSignedIn(false), [setSignedIn]);

  if (state.kind === "ready" && state.signedIn) {
    return <Home auth={state.auth} scoutApiUrl={state.scoutApiUrl} scoutDemo={state.scoutDemo} onSignedOut={onSignedOut} />;
  }

  return (
    <Shell title="Travel Tabby" subtitle="Who owes what, after the trip">
      <Content>
        {state.kind === "loading" && <Loading>Loading…</Loading>}
        {state.kind === "error" && <Problem className="mt-0">Travel Tabby isn't reachable right now.</Problem>}
        {state.kind === "ready" && <SignIn auth={state.auth} onSignedIn={onSignedIn} />}
      </Content>
    </Shell>
  );
}
