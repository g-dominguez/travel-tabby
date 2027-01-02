import { useEffect, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { card, hint, label, primaryButton, Problem, secondaryButton, smallButton } from "./ui";

/** The API's answer about a Trip's Forwarding Address (see handler.py). */
export type ForwardingState = {
  /** null while forwarding is off. */
  address: string | null;
  /** False on the demo: it shows the same screens, but no email arrives there (ADR 0007). */
  receivesEmail: boolean;
};

/**
 * The Conductor's Email forwarding card on the Trip tab: the Trip's Forwarding Address, which
 * the Conductor forwards Booking Confirmations to. Only the Conductor ever gets this card.
 */
export function Forwarding({ auth, tripId, onSignedOut }: { auth: Auth; tripId: string; onSignedOut: () => void }) {
  const [state, setState] = useState<ForwardingState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const path = `/api/trips/${tripId}/forwarding`;

  useEffect(() => {
    apiGet<ForwardingState>(auth, path)
      .then(setState)
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setProblem("Couldn't load email forwarding.")));
  }, [auth, path, onSignedOut]);

  async function change(send: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    try {
      setState((await send()) as ForwardingState);
    } catch (error) {
      if (error instanceof SignedOut) return onSignedOut();
      setProblem(error instanceof Refused ? error.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const turnOn = () => change(() => apiSend(auth, "POST", path, {}));

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setProblem("Couldn't copy. Select the address and copy it instead.");
    }
  }

  return (
    <section aria-labelledby="forwarding" className={`mt-4 ${card} text-sm`}>
      <h2 id="forwarding" className={label}>
        Email forwarding
      </h2>
      {state && !state.address && (
        <>
          <p className="mt-1">
            Get a private address for this Trip. Forward booking emails to it and they wait as drafts for you to check.
          </p>
          <button type="button" disabled={busy} onClick={turnOn} className={`mt-3 w-full ${primaryButton}`}>
            Turn on email forwarding
          </button>
        </>
      )}
      {state?.address && (
        <>
          <div className="mt-2 flex items-center gap-2">
            <p className="flex-1 break-all font-mono font-semibold">{state.address}</p>
            <button type="button" onClick={() => copy(state.address!)} className={`shrink-0 ${smallButton}`}>
              Copy
            </button>
          </div>
          {copied && (
            <p role="status" className={hint}>
              Copied
            </p>
          )}
          <p className={hint}>Only email you forward from your own address is accepted. Keep it private.</p>
          {!state.receivesEmail && (
            <p className={hint}>This is the demo: it doesn't receive email, so nothing sent here arrives.</p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Get a new address? The current one stops working right away.")) turnOn();
              }}
              className={`flex-1 ${secondaryButton}`}
            >
              New address
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Turn off email forwarding? This address stops working right away.")) {
                  change(() => apiDelete(auth, path));
                }
              }}
              className={`flex-1 ${secondaryButton}`}
            >
              Turn off
            </button>
          </div>
        </>
      )}
      {problem && <Problem>{problem}</Problem>}
    </section>
  );
}
