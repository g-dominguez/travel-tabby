import { type FormEvent, useState } from "react";
import type { Auth, PendingSignIn } from "./auth";

const input = "mt-1 w-full rounded border border-line bg-white px-3 py-2";
const button = "mt-4 w-full rounded bg-brand px-3 py-2 font-medium text-white disabled:opacity-60";

export function SignIn({ auth, onSignedIn }: { auth: Auth; onSignedIn: () => void }) {
  const [pending, setPending] = useState<PendingSignIn | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email"));
    setBusy(true);
    setProblem(null);
    try {
      setPending(await auth.sendCode(email));
    } catch {
      setProblem("Couldn't send a code right now. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code"));
    setBusy(true);
    setProblem(null);
    try {
      if (await auth.confirmCode(pending!, code)) return onSignedIn();
      setProblem("That code didn't work. Check it, or start again for a new one.");
    } catch {
      setProblem("Couldn't sign in right now. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  if (!pending) {
    return (
      <form onSubmit={sendCode} className="mt-6">
        <label className="block text-sm font-medium">
          Email
          <input name="email" type="email" required autoComplete="email" className={input} />
        </label>
        <button type="submit" disabled={busy} className={button}>
          Email me a sign-in code
        </button>
        {problem && <p role="alert" className="mt-3 text-sm text-red-700">{problem}</p>}
      </form>
    );
  }

  return (
    <form onSubmit={confirm} className="mt-6">
      {/* Worded the same whether or not the email has an account. */}
      <p className="text-sm">If {pending.email} is on a Trip, we've emailed it a sign-in code.</p>
      <label className="mt-4 block text-sm font-medium">
        Code
        <input
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          className={input}
        />
      </label>
      <button type="submit" disabled={busy} className={button}>
        Sign in
      </button>
      {problem && <p role="alert" className="mt-3 text-sm text-red-700">{problem}</p>}
      <button type="button" onClick={() => setPending(null)} className="mt-3 text-sm underline">
        Start again
      </button>
    </form>
  );
}
