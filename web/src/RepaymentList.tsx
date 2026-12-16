import { type FormEvent, useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { formatAmount, parseAmount } from "./expenses";
import type { ConductorRepayment, RepaymentRequest } from "./repayments";
import { ChipGroups } from "./ChipGroups";
import { BalanceAmount, type DashboardData, StatusBadge } from "./Dashboard";
import { formatDate, formatMoment, type RosterTraveler, type Trip } from "./trips";
import { card, fieldLabel, hint, input, label as smallCaps, Loading, primaryButton, Problem, smallButton, textButton } from "./ui";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /** editing: "new" while recording a Repayment, or the ID of the one being edited.
   * balances: each Traveler's row from the Dashboard, for the summary card. */
  | { kind: "ok"; repayments: ConductorRepayment[]; balances: DashboardData["travelers"]; editing: string | null };

/**
 * The Conductor's Repayments tab: every one recorded on the Trip, behind Traveler chips. With All
 * they're grouped by who they were from; a Traveler's chip shows their figures, as on the Dashboard,
 * then their Repayments. Recording or editing one shows its form in place of the list.
 */
export function Repayments({
  auth,
  trip,
  onSignedOut,
  onChanged,
  travelerShown,
  onShowTraveler,
}: {
  auth: Auth;
  trip: Trip;
  onSignedOut: () => void;
  /** After a Repayment is recorded, edited or deleted: the Dashboard's figures have changed. */
  onChanged: () => void;
  /** The ID of the Traveler whose chip is on, or null for All. Kept outside, so the Dashboard can choose it. */
  travelerShown: string | null;
  onShowTraveler: (travelerId: string | null) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const headingId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const path = `/api/trips/${trip.id}/repayments`;

  const dashboardPath = `/api/trips/${trip.id}/dashboard`;

  useEffect(() => {
    Promise.all([
      apiGet<{ repayments: ConductorRepayment[] }>(auth, path),
      apiGet<DashboardData>(auth, dashboardPath),
    ])
      .then(([{ repayments }, { travelers }]) => setState({ kind: "ok", repayments, balances: travelers, editing: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, dashboardPath, onSignedOut]);

  if (state.kind === "loading") return <Loading>Loading Repayments…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load the Repayments.</Problem>;

  const { repayments, balances, editing } = state;
  const show = (next: ConductorRepayment[]) => {
    const sorted = newestFirst(next);
    setState({ kind: "ok", repayments: sorted, balances, editing: null });
    onChanged();
    // The summary card's figures have changed too. Until they're back, the old ones show.
    apiGet<DashboardData>(auth, dashboardPath)
      .then(({ travelers }) => setState((now) => (now.kind === "ok" ? { ...now, balances: travelers } : now)))
      .catch((error) => {
        if (error instanceof SignedOut) onSignedOut();
      });
  };
  const editingRepayment = repayments.find((r) => r.id === editing);
  // The Conductor has no Balance, so never repays themselves. A deactivated Traveler gets no new
  // Repayment until reactivated, but one they already have can still be edited.
  const payers = (trip.travelers ?? []).filter(
    (t) => !t.isConductor && (t.active || t.id === editingRepayment?.travelerId),
  );
  // A chip per Traveler, in roster order. Never the Conductor; a deactivated Traveler only if they have Repayments.
  const chips = (trip.travelers ?? []).filter(
    (t) => !t.isConductor && (t.active || repayments.some((r) => r.travelerId === t.id)),
  );
  const nameOf = (id: string) => chips.find((t) => t.id === id)?.name ?? "";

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
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">
        Repayments
      </h2>
      {editing ? (
        <RepaymentForm
          key={editing}
          payers={payers}
          initial={editingRepayment}
          onSubmit={save}
          onCancel={() => setState({ ...state, editing: null })}
        />
      ) : (
        <>
          <button
            type="button"
            onClick={() => setState({ ...state, editing: "new" })}
            className={`w-full ${primaryButton}`}
          >
            Record a Repayment
          </button>
          {problem && <Problem>{problem}</Problem>}
          <div className="mt-4">
            <ChipGroups
              chipsName="Traveler"
              keys={chips.map((t) => t.id)}
              keyOf={(repayment) => repayment.travelerId}
              nameOf={nameOf}
              items={repayments}
              noun={["Repayment", "Repayments"]}
              subtotal={(_, theirs) => theirs.reduce((sum, r) => sum + r.amount, 0)}
              totalName="Total"
              nothingYet="No Repayments yet."
              nothingIn={() => "No Repayments yet."}
              summary={(travelerId) => (
                <TravelerSummary name={nameOf(travelerId)} row={balances.find((b) => b.travelerId === travelerId)} />
              )}
              renderItem={(repayment) => (
                <RepaymentRow
                  key={repayment.id}
                  repayment={repayment}
                  onEdit={() => setState({ ...state, editing: repayment.id })}
                  onDelete={() => remove(repayment)}
                />
              )}
              selected={travelerShown}
              onSelect={onShowTraveler}
            />
          </div>
        </>
      )}
    </section>
  );
}

/** A Traveler's figures, the same as their Dashboard row. */
function TravelerSummary({ name, row }: { name: string; row?: DashboardData["travelers"][number] }) {
  return (
    <section aria-label={`${name}'s Balance`} className={`mt-4 ${card} text-sm`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-bold">{name}</h3>
        {row && <StatusBadge status={row.status} />}
      </div>
      {row && (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          {(
            [
              ["Shares", formatAmount(row.shares)],
              ["Repaid", formatAmount(row.repaid)],
              ["Balance", <BalanceAmount balance={row.balance} />],
            ] as const
          ).map(([term, value]) => (
            <div key={term}>
              <dt className={smallCaps}>{term}</dt>
              <dd className="mt-1 font-mono font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function RepaymentRow({
  repayment,
  onEdit,
  onDelete,
}: {
  repayment: ConductorRepayment;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="rounded-2xl bg-white p-4 text-sm">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand font-bold text-white"
        >
          {repayment.name.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{repayment.name}</p>
          <p className="text-xs text-muted">
            paid {formatDate(repayment.date)}
            {repayment.method && ` · ${repayment.method}`}
          </p>
        </div>
        <span className="shrink-0 font-mono font-bold tabular-nums">{formatAmount(repayment.amount)}</span>
      </div>
      {repayment.note && <p className="mt-2 whitespace-pre-wrap text-muted">{repayment.note}</p>}
      <div className="mt-3 flex items-center gap-2">
        <p className="flex-1 text-xs text-muted">Updated {formatMoment(repayment.lastUpdated)}</p>
        <button type="button" aria-label={`Edit ${label(repayment)}`} onClick={onEdit} className={smallButton}>
          Edit
        </button>
        <button type="button" aria-label={`Delete ${label(repayment)}`} onClick={onDelete} className={smallButton}>
          Delete
        </button>
      </div>
    </li>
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
    <form onSubmit={submit} className={card}>
      <h3 className="text-lg font-bold">{initial ? "Edit Repayment" : "New Repayment"}</h3>
      <label className={`mt-4 ${fieldLabel}`}>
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
      <label className={`mt-4 ${fieldLabel}`}>
        Amount
        <input
          name="amount"
          defaultValue={initial && formatAmount(initial.amount)}
          inputMode="decimal"
          autoComplete="off"
          className={input}
        />
      </label>
      <p className={hint}>
        More than they owe is fine: the extra shows as a Credit.
      </p>
      <label className={`mt-4 ${fieldLabel}`}>
        Date paid
        <input name="date" type="date" defaultValue={initial?.date} className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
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
      <label className={`mt-4 ${fieldLabel}`}>
        Note
        <textarea name="note" defaultValue={initial?.note} maxLength={2000} rows={2} className={input} />
      </label>

      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex items-center gap-2">
        <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
          Save Repayment
        </button>
        <button type="button" onClick={onCancel} className={textButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}
