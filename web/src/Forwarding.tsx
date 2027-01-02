import { useEffect, useState } from "react";
import { Refused, SignedOut, type TripCalls } from "./tripApi";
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
export function Forwarding({ api, onSignedOut }: { api: TripCalls; onSignedOut: () => void }) {
  const [state, setState] = useState<ForwardingState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getForwarding()
      .then(setState)
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setProblem("Couldn't load email forwarding.")));
  }, [api, onSignedOut]);

  async function change(send: () => Promise<ForwardingState>) {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    try {
      setState(await send());
    } catch (error) {
      if (error instanceof SignedOut) return onSignedOut();
      setProblem(error instanceof Refused ? error.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const turnOn = () => change(api.newForwardingAddress);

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
                  change(api.turnOffForwarding);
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
