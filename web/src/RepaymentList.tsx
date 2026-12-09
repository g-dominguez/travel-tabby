import { type FormEvent, useEffect, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { formatAmount, parseAmount } from "./expenses";
import type { ConductorRepayment, RepaymentRequest } from "./repayments";
import { formatDate, formatMoment, type RosterTraveler, type Trip } from "./trips";

const input = "mt-1 w-full rounded border border-gray-300 px-3 py-2";
const smallButton = "rounded border border-gray-300 px-2 py-1 text-xs";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /** editing: "new" while recording a Repayment, or the ID of the one being edited. */
  | { kind: "ok"; repayments: ConductorRepayment[]; editing: string | null };

/** The Conductor's Repayments: every one recorded on the Trip, with who it was from. */
export function Repayments({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [problem, setProblem] = useState<string | null>(null);
  const path = `/api/trips/${trip.id}/repayments`;
  // The Conductor has no Balance, so never repays themselves. A deactivated Traveler may still pay back.
  const payers = (trip.travelers ?? []).filter((t) => !t.isConductor);

  useEffect(() => {
    apiGet<{ repayments: ConductorRepayment[] }>(auth, path)
      .then(({ repayments }) => setState({ kind: "ok", repayments, editing: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  if (state.kind === "loading") return <p role="status" className="mt-6">Loading Repayments…</p>;
  if (state.kind === "error") return <p role="alert" className="mt-6">Couldn't load the Repayments.</p>;

  const { repayments, editing } = state;
  const show = (next: ConductorRepayment[]) => setState({ kind: "ok", repayments: newestFirst(next), editing: null });
  const editingRepayment = repayments.find((r) => r.id === editing);

  async function save(request: RepaymentRequest) {
    if (editingRepayment) {
      const saved = await apiSend<ConductorRepayment>(auth, "PUT", `${path}/${editingRepayment.id}`, request);
      show(repayments.map((r) => (r.id === saved.id ? saved : r)));
    } else {
      show([await apiSend<ConductorRepayment>(auth, "POST", path, request), ...repayments]);
    }
  }

  async function remove(repayment: ConductorRepayment) {
    if (!window.confirm(`Delete ${label(repayment)}?`)) return;
    setProblem(null);
    try {
      await apiDelete(auth, `${path}/${repayment.id}`);
      show(repayments.filter((r) => r.id !== repayment.id));
    } catch (error) {
      if (error instanceof SignedOut) return onSignedOut();
      setProblem(error instanceof Refused ? error.message : "Couldn't delete right now. Try again in a minute.");
    }
  }

  return (
    <>
      <h3 className="mt-6 text-sm font-medium">Repayments</h3>
      {editing ? (
        <RepaymentForm
          key={editing}
          payers={payers}
          initial={editingRepayment}
          onSubmit={save}
          onCancel={() => setState({ ...state, editing: null })}
        />
      ) : (
        <button
          type="button"
          onClick={() => setState({ ...state, editing: "new" })}
          className="mt-2 rounded bg-teal-700 px-3 py-2 text-sm font-medium text-white"
        >
          Record a Repayment
        </button>
      )}
      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      {repayments.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">No Repayments yet.</p>
      ) : (
        <ul aria-label="Repayments" className="mt-2 divide-y divide-gray-200">
          {repayments.map((repayment) => (
            <li key={repayment.id} className="py-3 text-sm">
              <div className="flex justify-between gap-2">
                <span className="font-medium">{repayment.name}</span>
                <span>{formatAmount(repayment.amount)}</span>
              </div>
              <p className="text-xs text-gray-600">
                paid {formatDate(repayment.date)}
                {repayment.method && ` · ${repayment.method}`}
              </p>
              {repayment.note && <p className="mt-1 whitespace-pre-wrap text-gray-700">{repayment.note}</p>}
              <div className="mt-1 flex items-center gap-2">
                <p className="flex-1 text-xs text-gray-500">Updated {formatMoment(repayment.lastUpdated)}</p>
                <button
                  type="button"
                  aria-label={`Edit ${label(repayment)}`}
                  onClick={() => setState({ ...state, editing: repayment.id })}
                  className={smallButton}
                >
                  Edit
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${label(repayment)}`}
                  onClick={() => remove(repayment)}
                  className={smallButton}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** "Theo's Repayment of 133.00": names a Repayment for buttons and the delete question. */
function label(repayment: ConductorRepayment): string {
  return `${repayment.name}'s Repayment of ${formatAmount(repayment.amount)}`;
}

/** The order the API lists them in: newest payment date first, then most recently updated. */
function newestFirst(repayments: ConductorRepayment[]): ConductorRepayment[] {
  const key = (r: ConductorRepayment) => `${r.date} ${r.lastUpdated}`;
  return [...repayments].sort((a, b) => key(b).localeCompare(key(a)));
}

/** Record a Repayment, or edit one (initial). The whole Repayment is sent every time. */
function RepaymentForm({
  payers,
  initial,
  onSubmit,
  onCancel,
}: {
  payers: RosterTraveler[];
  initial?: ConductorRepayment;
  onSubmit: (request: RepaymentRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    if (!text("travelerId")) return setProblem("Choose who the Repayment is from");
    const amount = parseAmount(text("amount"));
    if (amount === null) return setProblem("Amount must be an amount like 12.50");
    setProblem(null);
    setBusy(true);
    try {
      await onSubmit({
        travelerId: text("travelerId"),
        amount,
        date: text("date"),
        method: text("method"),
        note: text("note"),
      });
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-2 rounded border border-gray-200 p-3">
      <label className="block text-sm">
        From
        <select name="travelerId" defaultValue={initial?.travelerId ?? ""} className={input}>
          <option value="">Choose a Traveler</option>
          {payers.map((traveler) => (
            <option key={traveler.id} value={traveler.id}>
              {traveler.active ? traveler.name : `${traveler.name} (deactivated)`}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-2 block text-sm">
        Amount
        <input
          name="amount"
          defaultValue={initial && formatAmount(initial.amount)}
          inputMode="decimal"
          autoComplete="off"
          className={input}
        />
      </label>
      <p className="mt-1 text-xs text-gray-600">
        More than they owe is fine: the extra shows as a Credit.
      </p>
      <label className="mt-2 block text-sm">
        Date paid
        <input name="date" type="date" defaultValue={initial?.date} className={input} />
      </label>
      <label className="mt-2 block text-sm">
        Method
        <input
          name="method"
          defaultValue={initial?.method}
          maxLength={50}
          placeholder="Venmo, Zelle, cash…"
          autoComplete="off"
          className={input}
        />
      </label>
      <label className="mt-2 block text-sm">
        Note
        <textarea name="note" defaultValue={initial?.note} maxLength={2000} rows={2} className={input} />
      </label>

      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="flex-1 rounded bg-teal-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          Save Repayment
        </button>
        <button type="button" onClick={onCancel} className="px-3 py-2 text-sm underline">
          Cancel
        </button>
      </div>
    </form>
  );
}
