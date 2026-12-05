import { useEffect, useState } from "react";

type Health = { status: string; stage: string; table: string };

type State = { kind: "loading" } | { kind: "ok"; health: Health } | { kind: "error" };

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    fetch("/api/health")
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((health: Health) => setState({ kind: "ok", health }))
      .catch(() => setState({ kind: "error" }));
  }, []);

  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-semibold">Travel Tabby</h1>
      <p className="mt-4 text-sm" role="status">
        {state.kind === "loading" && "Checking the API…"}
        {state.kind === "ok" && `API ok · ${state.health.stage} · table ${state.health.table}`}
        {state.kind === "error" && "The API isn't reachable right now."}
      </p>
    </main>
  );
}
