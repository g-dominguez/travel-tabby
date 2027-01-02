import { type FormEvent, useState } from "react";
import type { Auth, PendingSignIn } from "./auth";
import { card, fieldLabel, hint, input, primaryButton, Problem, secondaryButton, textButton } from "./ui";

const button = `mt-4 w-full ${primaryButton}`;

export function SignIn({ auth, onSignedIn }: { auth: Auth; onSignedIn: () => void }) {
  const [pending, setPending] = useState<PendingSignIn | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [demoProblem, setDemoProblem] = useState<string | null>(null);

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

  async function tryAs(email: string) {
    setBusy(true);
    setDemoProblem(null);
    try {
      await auth.tryAs(email);
      return onSignedIn();
    } catch {
      setDemoProblem("Couldn't sign in to the demo right now. Try again in a minute.");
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
    const demo = auth.demoUsers;
    return (
      <>
        {demo && (
          <section className={`mb-4 ${card}`}>
            <h2 className="text-lg font-bold">Try the demo</h2>
            <p className="mt-1 text-sm text-muted">Sign in as a made-up Conductor or Traveler, no email needed.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => tryAs(demo.conductor)} className={primaryButton}>
                Try as Conductor
              </button>
              <button type="button" disabled={busy} onClick={() => tryAs(demo.traveler)} className={secondaryButton}>
                Try as Traveler
              </button>
            </div>
            <button type="button" disabled={busy} onClick={() => tryAs(demo.secondTraveler)} className={`mt-2 ${textButton}`}>
              Try as another Traveler
            </button>
            <p className={hint}>Another Traveler sees the other side of what they and the first one owe each other.</p>
            {demoProblem && <Problem>{demoProblem}</Problem>}
          </section>
        )}
        {/* No email code on the demo (#43): anyone can add a real email there, so its pool sends no codes. */}
        {!demo && (
          <form onSubmit={sendCode} className={card}>
            <h2 className="text-lg font-bold">Sign in</h2>
            <p className="mt-1 text-sm text-muted">We'll email you a one-time code. No password needed.</p>
            <label className={`mt-4 ${fieldLabel}`}>
              Email
              <input name="email" type="email" required autoComplete="email" className={input} />
            </label>
            <button type="submit" disabled={busy} className={button}>
              Email me a sign-in code
            </button>
            {problem && <Problem>{problem}</Problem>}
          </form>
        )}
      </>
    );
  }

  return (
    <form onSubmit={confirm} className={card}>
      {/* Worded the same whether or not the email has an account. */}
      <p className="text-sm">If {pending.email} is on a Trip, we've emailed it a sign-in code.</p>
      <label className={`mt-4 ${fieldLabel}`}>
        Code
        <input
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          className={`${input} font-mono tracking-[0.3em]`}
        />
      </label>
      <button type="submit" disabled={busy} className={button}>
        Sign in
      </button>
      {problem && <Problem>{problem}</Problem>}
      <button type="button" onClick={() => setPending(null)} className={`mt-2 ${textButton}`}>
        Start again
      </button>
    </form>
  );
}
