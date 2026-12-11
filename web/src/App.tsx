import { useCallback, useEffect, useState } from "react";
import { type Auth, type AuthConfig, createAuth } from "./auth";
import { Logo } from "./Cat";
import { Home } from "./Home";
import { SignIn } from "./SignIn";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; auth: Auth; signedIn: boolean };

/** Loads this stage's sign-in settings (written to /config.json at deploy), then signs in or shows home. */
export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    fetch("/config.json")
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((config: AuthConfig) => {
        const auth = createAuth(config);
        setState({ kind: "ready", auth, signedIn: auth.isSignedIn() });
      })
      .catch(() => setState({ kind: "error" }));
  }, []);

  const setSignedIn = useCallback(
    (signedIn: boolean) => setState((s) => (s.kind === "ready" ? { ...s, signedIn } : s)),
    [],
  );
  const onSignedIn = useCallback(() => setSignedIn(true), [setSignedIn]);
  const onSignedOut = useCallback(() => setSignedIn(false), [setSignedIn]);

  if (state.kind === "ready" && state.signedIn) return <Home auth={state.auth} onSignedOut={onSignedOut} />;

  return (
    <main className="min-h-screen bg-bg text-brand">
      <div className="mx-auto max-w-md p-6">
        <div className="flex items-center gap-3">
          <Logo />
          <h1 className="text-2xl font-bold">Travel Tabby</h1>
        </div>
        {state.kind === "loading" && <p role="status" className="mt-4 text-sm">Loading…</p>}
        {state.kind === "error" && <p role="alert" className="mt-4 text-sm">Travel Tabby isn't reachable right now.</p>}
        {state.kind === "ready" && <SignIn auth={state.auth} onSignedIn={onSignedIn} />}
      </div>
    </main>
  );
}
