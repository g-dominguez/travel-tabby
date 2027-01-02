import { type FormEvent, useEffect, useState } from "react";
import { formatAmount, parseAmount, type TravelerExpense, type TravelerExpenseRequest } from "./expenses";
import { MyExpenses } from "./MyExpenses";
import { TravelerExpenseForm } from "./TravelerExpenseForm";
import type { Line, ListedRepayment } from "./repayments";
import { localToday } from "./today";
import { Refused, SignedOut, type TripCalls } from "./tripApi";
import type { Trip } from "./trips";
import { card, fieldLabel, hint, input, label, Loading, Problem, primaryButton, textButton } from "./ui";

type View = "People" | "Expenses";

/**
 * A Traveler's Expenses tab (#155, the prototype's layout C): a People | Expenses switch. People
 * has a card per person they owe or who owes them (ADR 0012: one line per pair, no overall total),
 * and everyone they're settled up with in one line. Expenses lists the Expenses they paid or are in.
 */
export function TravelerMoney({ api, trip, onSignedOut }: { api: TripCalls; trip: Trip; onSignedOut: () => void }) {
  const [view, setView] = useState<View>("People");
  /** The person whose page is open, if any. */
  const [person, setPerson] = useState<Line | null>(null);
  /** Counts money changes made here (an Expense or a Repayment): both views load again after each. */
  const [changes, setChanges] = useState(0);
  const changed = () => setChanges((n) => n + 1);
  /** The Add Expense form, or the Edit form for one the Traveler paid. */
  const [form, setForm] = useState<{ kind: "add" } | { kind: "edit"; expense: TravelerExpense } | null>(null);
  const canWrite = trip.viewer.canWrite;

  if (form) {
    const save = async (request: TravelerExpenseRequest) => {
      if (form.kind === "add") await api.addExpense(request);
      else await api.editExpense(form.expense.id, request);
      setForm(null);
      changed();
    };
    return (
      <TravelerExpenseForm
        trip={trip}
        initial={form.kind === "edit" ? form.expense : undefined}
        splitOf={api.splitExpense}
        onSubmit={save}
        onCancel={() => setForm(null)}
      />
    );
  }

  if (person) {
    return (
      <PersonPage
        api={api}
        trip={trip}
        line={person}
        onBack={() => setPerson(null)}
        onRecorded={() => {
          changed();
          setPerson(null);
        }}
        onSignedOut={onSignedOut}
      />
    );
  }

  return (
    <>
      <div role="tablist" aria-label="Money" className="grid grid-cols-2 rounded-full bg-white p-1 text-sm font-semibold">
        {(["People", "Expenses"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={view === name}
            onClick={() => setView(name)}
            className={`rounded-full py-2 ${view === name ? "bg-brand text-white" : "text-muted"}`}
          >
            {name}
          </button>
        ))}
      </div>
      <p className={`mt-3 ${hint}`}>Every amount is in {trip.currency}.</p>
      {view === "People" ? (
        <People key={changes} api={api} trip={trip} onOpen={setPerson} onSignedOut={onSignedOut} />
      ) : (
        <MyExpenses
          key={changes}
          api={api}
          you={trip.viewer.travelerId}
          onEdit={canWrite ? (expense) => setForm({ kind: "edit", expense }) : undefined}
          onDeleted={canWrite ? changed : undefined}
          onSignedOut={onSignedOut}
        />
      )}
      {canWrite && (
        <button type="button" onClick={() => setForm({ kind: "add" })} className={`mt-6 w-full ${primaryButton}`}>
          + Add an Expense you paid
        </button>
      )}
    </>
  );
}

function People({
  api,
  trip,
  onOpen,
  onSignedOut,
}: {
  api: TripCalls;
  trip: Trip;
  onOpen: (line: Line) => void;
  onSignedOut: () => void;
}) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; lines: Line[] }>({ kind: "loading" });
  useEffect(() => {
    api
      .myLines()
      .then((lines) => setState({ kind: "ok", lines }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [api, onSignedOut]);

  if (state.kind === "loading") return <Loading>Loading who owes whom…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load who owes whom.</Problem>;

  const open = state.lines.filter((line) => line.balance !== 0);
  const settled = state.lines.filter((line) => line.balance === 0);
  if (state.lines.length === 0) return <p className="mt-4 text-sm text-muted">Nothing shared with anyone yet.</p>;

  return (
    <section aria-label="Who owes whom">
      {open.length > 0 && (
        <ul aria-label="People" className="mt-4 grid grid-cols-2 gap-3">
          {open.map((line) => (
            <PersonCard key={line.travelerId} line={line} canRecord={canRecordFrom(trip, line)} onOpen={() => onOpen(line)} />
          ))}
        </ul>
      )}
      {settled.length > 0 && (
        <p className="mt-3 text-sm text-muted">
          <span aria-hidden="true">✓ </span>
          <span>Settled up with {names(settled)}</span>
        </p>
      )}
    </section>
  );
}

/** One person's line: "You owe Sam" or "Priya owes you", the amount always positive. Tapping it opens their page. */
function PersonCard({ line, canRecord, onOpen }: { line: Line; canRecord: boolean; onOpen: () => void }) {
  const theyOwe = line.balance < 0;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex h-full w-full flex-col items-start rounded-3xl bg-white p-4 text-left">
        <Initial name={line.name} />
        <p className="mt-3 text-sm">{sentence(line)}</p>
        <p className={`font-mono text-2xl font-bold tabular-nums ${theyOwe ? "text-accent-text" : ""}`}>{formatAmount(Math.abs(line.balance))}</p>
        {canRecord && <p className="mt-2 text-xs font-semibold underline">Record a Repayment</p>}
      </button>
    </li>
  );
}

/** "You owe Sam" or "Priya owes you": a line's direction, never a negative amount (ADR 0012). */
function sentence(line: Line): string {
  return line.balance < 0 ? `${line.name} owes you` : `You owe ${line.name}`;
}

/** Whether the viewer can record a Repayment from this person: they owe the viewer, the viewer can write
 * (not deactivated, not a preview), and they're active, so still on the roster. */
function canRecordFrom(trip: Trip, line: Line): boolean {
  return line.balance < 0 && trip.viewer.canWrite && onRoster(trip, line);
}

function onRoster(trip: Trip, line: Line): boolean {
  return trip.roster.some((t) => t.id === line.travelerId);
}

/** One row of what makes up a line: an Expense one of the two paid, or a Repayment between them. */
type Between = { id: string; title: string; detail: string; amount: number };

/** What's between the viewer and one person, from what the viewer can see: nothing is worked out here (ADR 0013). */
function between(line: Line, you: string, expenses: TravelerExpense[], repayments: ListedRepayment[]): Between[] {
  const them = line.travelerId;
  const rows: Between[] = [];
  for (const expense of expenses) {
    if (expense.paidBy.travelerId === them && expense.myShare > 0) {
      rows.push({ id: expense.id, title: expense.description, detail: `${line.name} paid, your Share`, amount: expense.myShare });
    } else if (expense.paidBy.travelerId === you) {
      const theirs = expense.shares.find((share) => share.travelerId === them);
      if (theirs) rows.push({ id: expense.id, title: expense.description, detail: `You paid, ${line.name}'s Share`, amount: theirs.amount });
    }
  }
  for (const repayment of repayments) {
    if ("sentTo" in repayment) {
      if (repayment.sentTo.travelerId === them)
        rows.push({ id: repayment.id, title: "Repayment", detail: `You repaid ${line.name}`, amount: repayment.amount });
    } else if (repayment.travelerId === them) {
      rows.push({ id: repayment.id, title: "Repayment", detail: `${line.name} repaid you`, amount: repayment.amount });
    }
  }
  return rows;
}

/**
 * One person's page: the line, the Expenses and Repayments between you, and what you can do about it.
 * When they owe you: Record a Repayment from them, filled in with what they owe. When you owe the
 * Conductor: how to pay them. When you owe anyone else: they record it once you've paid.
 */
function PersonPage({
  api,
  trip,
  line,
  onBack,
  onRecorded,
  onSignedOut,
}: {
  api: TripCalls;
  trip: Trip;
  line: Line;
  onBack: () => void;
  onRecorded: () => void;
  onSignedOut: () => void;
}) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; rows: Between[] }>({ kind: "loading" });
  useEffect(() => {
    Promise.all([api.myExpenses(), api.repayments()])
      .then(([mine, repayments]) => setState({ kind: "ok", rows: between(line, trip.viewer.travelerId, mine.expenses, repayments) }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [api, line, trip.viewer.travelerId, onSignedOut]);

  const theyOwe = line.balance < 0;
  const conductor = trip.roster[0]?.id === line.travelerId;
  return (
    <section aria-label={sentence(line)}>
      <button type="button" onClick={onBack} className={`-ml-3 ${textButton}`}>
        ‹ Everyone
      </button>
      <div className={`mt-2 flex items-center gap-4 ${card}`}>
        <Initial name={line.name} />
        <h2 className="text-sm font-normal">
          {sentence(line)}
          <span className="block font-mono text-4xl font-bold tabular-nums">{formatAmount(Math.abs(line.balance))}</span>
        </h2>
      </div>
      <p className={`mt-3 ${hint}`}>Every amount is in {trip.currency}.</p>

      <h3 className={`mt-6 ${label}`}>What makes it up</h3>
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "error" && <Problem>Couldn't load what's between you.</Problem>}
      {state.kind === "ok" &&
        (state.rows.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nothing you can see.</p>
        ) : (
          <ul aria-label={`Between you and ${line.name}`} className="mt-2 divide-y divide-line rounded-2xl bg-white text-sm">
            {state.rows.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  {row.title}
                  <span className="block text-xs text-muted">{row.detail}</span>
                </span>
                <span className="font-mono tabular-nums">{formatAmount(row.amount)}</span>
              </li>
            ))}
          </ul>
        ))}

      <div className="mt-6">
        {theyOwe ? (
          canRecordFrom(trip, line) ? (
            <RecordRepayment api={api} line={line} onRecorded={onRecorded} onCancel={onBack} />
          ) : (
            !onRoster(trip, line) && (
              <p className={hint}>{line.name} is deactivated, so no Repayment from them can be recorded for now.</p>
            )
          )
        ) : conductor ? (
          <section aria-label={`How to pay ${line.name}`} className="rounded-3xl bg-brand p-5 text-white">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/70">How to pay {line.name}</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm">{trip.howToPay || "Not set yet."}</p>
          </section>
        ) : (
          <p className={hint}>{line.name} records it when you pay them back.</p>
        )}
      </div>
    </section>
  );
}

/** Record a Repayment from someone who owes you (ADR 0012: whoever received the money records it). */
function RecordRepayment({
  api,
  line,
  onRecorded,
  onCancel,
}: {
  api: TripCalls;
  line: Line;
  onRecorded: () => void;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = `Record a Repayment from ${line.name}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const amount = parseAmount(text("amount"));
    if (amount === null) return setProblem("Amount must be an amount like 12.50");
    setProblem(null);
    setBusy(true);
    try {
      await api.addRepayment({ travelerId: line.travelerId, amount, date: text("date"), method: text("method"), note: text("note") });
      onRecorded();
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      setBusy(false);
    }
  }

  return (
    <form aria-label={title} onSubmit={submit} className={card}>
      <h3 className="text-lg font-bold">{title}</h3>
      <label className={`mt-4 ${fieldLabel}`}>
        Amount
        <input name="amount" defaultValue={formatAmount(Math.abs(line.balance))} inputMode="decimal" autoComplete="off" className={input} />
      </label>
      <p className={hint}>More than they owe is fine: you'll then owe them the extra.</p>
      <label className={`mt-4 ${fieldLabel}`}>
        Date paid
        <input name="date" type="date" defaultValue={localToday(new Date())} className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Method
        <input name="method" maxLength={50} placeholder="Venmo, Zelle, cash…" autoComplete="off" className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Note
        <textarea name="note" maxLength={2000} rows={2} className={input} />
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

function Initial({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-bg text-lg font-bold">
      {name.slice(0, 1)}
    </span>
  );
}

/** "Ana", "Ana and Ben", "Ana, Ben and Cai". */
function names(lines: Line[]): string {
  const all = lines.map((line) => line.name);
  return all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}
