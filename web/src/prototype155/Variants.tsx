/*
 * PROTOTYPE for #155, throwaway: three layouts of a Traveler's Expenses tab (ADR 0012), picked with ?variant=.
 *
 *   A  Ticket stack: a small ticket per person, Record a Repayment on the ticket's stub, Add Expense inline.
 *   B  Ledger: compact "You owe" / "Owed to you" rows, a bottom sheet for each person and for Add Expense.
 *   C  People | Expenses: a switch at the top, a page per person, Add Expense as a three-step form.
 *
 * The fields are fixed by ADR 0012, so the forms share them; what differs is where everything sits.
 */
import { type ReactNode, useEffect, useState } from "react";
import { fieldLabel, hint, input, label, primaryButton, smallButton, textButton } from "../ui";
import {
  CATEGORIES,
  CONDUCTOR,
  day,
  EXPENSES,
  HOW_TO_PAY,
  LINES,
  ME,
  money,
  notSaved,
  ROSTER,
  sentence,
  type Line,
  type ProtoExpense,
} from "./data";

const VARIANTS = [
  { key: "A", name: "Ticket stack" },
  { key: "B", name: "Ledger + sheets" },
  { key: "C", name: "People | Expenses" },
];

export function TravelerExpensesPrototype() {
  const [variant, setVariant] = useState(() => new URLSearchParams(window.location.search).get("variant") ?? "A");
  return (
    <>
      {variant === "A" && <VariantA />}
      {variant === "B" && <VariantB />}
      {variant === "C" && <VariantC />}
      <PrototypeSwitcher current={variant} onChange={setVariant} />
    </>
  );
}

const owing = LINES.filter((l) => l.balance !== 0);
const settled = LINES.filter((l) => l.balance === 0);
const settledLine = settled.length ? `Settled up with ${settled.map((l) => l.name).join(", ")}` : null;

/* ---------------------------------------------------------------- A: Ticket stack */

function VariantA() {
  const [adding, setAdding] = useState(false);
  const [repaying, setRepaying] = useState<string | null>(null);
  return (
    <>
      <p className={label}>Your lines</p>
      <ul className="mt-2 space-y-3">
        {owing.map((line) => (
          <li key={line.travelerId} className="relative overflow-hidden rounded-3xl bg-white shadow-lg">
            <div className="relative p-5 pb-5">
              <p className={label}>{line.balance > 0 ? `You owe ${line.name}` : `${line.name} owes you`}</p>
              <p className="mt-1 font-mono text-4xl font-bold tabular-nums">{money(line.balance)}</p>
              <span aria-hidden="true" className="absolute inset-x-4 bottom-0 border-t-2 border-dashed border-line" />
              <span aria-hidden="true" className="absolute -bottom-3 -left-3 h-6 w-6 rounded-full bg-bg" />
              <span aria-hidden="true" className="absolute -bottom-3 -right-3 h-6 w-6 rounded-full bg-bg" />
            </div>
            <div className="p-4 pt-4">
              {line.balance < 0 ? (
                repaying === line.travelerId ? (
                  <RepaymentForm line={line} onDone={() => setRepaying(null)} />
                ) : (
                  <button type="button" className={`${primaryButton} w-full`} onClick={() => setRepaying(line.travelerId)}>
                    Record a Repayment from {line.name}
                  </button>
                )
              ) : line.travelerId === CONDUCTOR ? (
                <p className="text-sm">
                  <span className={label}>How to pay {line.name}</span>
                  <span className="mt-1 block">{HOW_TO_PAY}</span>
                </p>
              ) : (
                <p className="text-xs text-muted">{line.name} records it when you pay them back.</p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {settledLine && <p className="mt-3 text-center text-sm text-muted">✓ {settledLine}</p>}

      <div className="mt-6">
        {adding ? (
          <div className="rounded-3xl bg-white p-5">
            <h3 className="font-bold">Add an Expense you paid</h3>
            <AddExpenseFields onDone={() => setAdding(false)} />
          </div>
        ) : (
          <button type="button" className={`${primaryButton} w-full`} onClick={() => setAdding(true)}>
            + Add an Expense you paid
          </button>
        )}
      </div>

      <p className={`mt-6 ${label}`}>Expenses you're in</p>
      <ul className="mt-2 space-y-2">
        {EXPENSES.map((e) => (
          <ExpenseCardA key={e.id} expense={e} />
        ))}
      </ul>
    </>
  );
}

function ExpenseCardA({ expense }: { expense: ProtoExpense }) {
  const mine = expense.payerId === ME;
  return (
    <li className="rounded-2xl bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{expense.description}</p>
          <p className="text-xs text-muted">
            {day(expense.date)} · {expense.category}
          </p>
          <p className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${mine ? "bg-brand text-white" : "bg-bg"}`}>
            {mine ? "You paid" : `Paid by ${expense.payerName}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p>
            <span className="text-xs text-muted">Your Share </span>
            <span className="font-mono font-bold tabular-nums">{expense.myShare === null ? "–" : money(expense.myShare)}</span>
          </p>
          <p className="text-xs text-muted">
            Total <span className="font-mono tabular-nums">{money(expense.total)}</span>
          </p>
        </div>
      </div>
      {mine && expense.shares && (
        <p className="mt-2 text-xs text-muted">{expense.shares.map((s) => `${s.name} ${money(s.amount)}`).join(" · ")}</p>
      )}
      {mine && expense.privateNote && <p className="mt-1 text-xs italic">🔒 {expense.privateNote}</p>}
      {mine && (
        <div className="mt-3 flex gap-2">
          <button type="button" className={smallButton} onClick={() => notSaved("open Edit Expense")}>
            Edit
          </button>
          <button type="button" className={smallButton} onClick={() => notSaved("delete this Expense")}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}

/* ---------------------------------------------------------------- B: Ledger + sheets */

function VariantB() {
  const [sheet, setSheet] = useState<{ kind: "person"; line: Line } | { kind: "add" } | null>(null);
  const youOwe = owing.filter((l) => l.balance > 0);
  const owedToYou = owing.filter((l) => l.balance < 0);
  const byDay = groupByDay(EXPENSES);
  return (
    <>
      <div className="overflow-hidden rounded-3xl bg-white">
        <LedgerGroup title="You owe" lines={youOwe} onOpen={(line) => setSheet({ kind: "person", line })} />
        <LedgerGroup title="Owed to you" lines={owedToYou} onOpen={(line) => setSheet({ kind: "person", line })} />
        {settledLine && <p className="border-t border-line px-5 py-3 text-sm text-muted">✓ {settledLine}</p>}
      </div>

      <p className={`mt-6 ${label}`}>Expenses</p>
      {byDay.map(([date, expenses]) => (
        <section key={date} className="mt-3">
          <h3 className="text-xs font-semibold text-muted">{day(date)}</h3>
          <ul className="mt-1 divide-y divide-line overflow-hidden rounded-2xl bg-white">
            {expenses.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{e.description}</p>
                  <p className="text-xs text-muted">
                    {e.payerId === ME ? "You paid" : `${e.payerName} paid`} {money(e.total)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono font-bold tabular-nums">{e.myShare === null ? "–" : money(e.myShare)}</p>
                  <p className="text-[10px] text-muted">your Share</p>
                </div>
                {e.payerId === ME && (
                  <button type="button" aria-label={`Edit ${e.description}`} className="text-muted" onClick={() => notSaved("open Edit Expense")}>
                    ✎
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <button
        type="button"
        aria-label="Add an Expense you paid"
        onClick={() => setSheet({ kind: "add" })}
        className="fixed bottom-36 right-[max(1.25rem,calc(50%-14rem+1.25rem))] z-40 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-3xl text-white shadow-xl"
      >
        +
      </button>

      {sheet?.kind === "person" && (
        <Sheet title={sentence(sheet.line)} onClose={() => setSheet(null)}>
          <PersonDetail line={sheet.line} onDone={() => setSheet(null)} />
        </Sheet>
      )}
      {sheet?.kind === "add" && (
        <Sheet title="Add an Expense you paid" onClose={() => setSheet(null)}>
          <AddExpenseFields onDone={() => setSheet(null)} />
        </Sheet>
      )}
    </>
  );
}

function LedgerGroup({ title, lines, onOpen }: { title: string; lines: Line[]; onOpen: (line: Line) => void }) {
  if (lines.length === 0) return null;
  return (
    <section className="border-b border-line last:border-b-0">
      <h3 className={`px-5 pt-4 ${label}`}>{title}</h3>
      <ul>
        {lines.map((line) => (
          <li key={line.travelerId}>
            <button type="button" onClick={() => onOpen(line)} className="flex w-full items-center gap-3 px-5 py-3 text-left">
              <Avatar name={line.name} />
              <span className="flex-1 font-semibold">{line.name}</span>
              <span className={`font-mono font-bold tabular-nums ${line.balance < 0 ? "text-accent-text" : ""}`}>{money(line.balance)}</span>
              <span aria-hidden="true" className="text-muted">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What's behind one person's line, and what you can do about it. */
function PersonDetail({ line, onDone }: { line: Line; onDone: () => void }) {
  const shared = EXPENSES.filter((e) => e.payerId === line.travelerId || (e.payerId === ME && e.shares?.some((s) => s.name === line.name)));
  return (
    <>
      <p className={label}>Shared with {line.name}</p>
      <ul className="mt-2 space-y-1 text-sm">
        {shared.map((e) => (
          <li key={e.id} className="flex justify-between">
            <span>
              {e.description} <span className="text-xs text-muted">({e.payerId === ME ? "you paid" : `${line.name} paid`})</span>
            </span>
          </li>
        ))}
        {shared.length === 0 && <li className="text-muted">Pre-trip bookings</li>}
      </ul>
      <div className="mt-5">
        {line.balance < 0 ? (
          <>
            <h3 className="font-bold">Record a Repayment from {line.name}</h3>
            <RepaymentForm line={line} onDone={onDone} />
          </>
        ) : line.travelerId === CONDUCTOR ? (
          <section className="rounded-3xl bg-brand p-5 text-white">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/70">How to pay {line.name}</h3>
            <p className="mt-2 text-sm">{HOW_TO_PAY}</p>
          </section>
        ) : (
          <p className={hint}>{line.name} records it when you pay them back.</p>
        )}
      </div>
    </>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-brand/40" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-10 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div aria-hidden="true" className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-line" />
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" className={textButton} onClick={onClose}>
            Close
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

function groupByDay(expenses: ProtoExpense[]): [string, ProtoExpense[]][] {
  const days = new Map<string, ProtoExpense[]>();
  for (const e of expenses) days.set(e.date, [...(days.get(e.date) ?? []), e]);
  return [...days.entries()];
}

/* ---------------------------------------------------------------- C: People | Expenses */

function VariantC() {
  const [view, setView] = useState<"People" | "Expenses">("People");
  const [person, setPerson] = useState<Line | null>(null);
  const [adding, setAdding] = useState(false);

  if (adding) return <AddExpenseSteps onDone={() => setAdding(false)} />;
  if (person) return <PersonPage line={person} onBack={() => setPerson(null)} />;

  return (
    <>
      <div role="tablist" className="grid grid-cols-2 rounded-full bg-white p-1 text-sm font-semibold">
        {(["People", "Expenses"] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            type="button"
            onClick={() => setView(v)}
            className={`rounded-full py-2 ${view === v ? "bg-brand text-white" : "text-muted"}`}
          >
            {v}
          </button>
        ))}
      </div>

      {view === "People" ? (
        <>
          <ul className="mt-4 grid grid-cols-2 gap-3">
            {owing.map((line) => (
              <li key={line.travelerId}>
                <button type="button" onClick={() => setPerson(line)} className="flex h-full w-full flex-col items-start rounded-3xl bg-white p-4 text-left">
                  <Avatar name={line.name} large />
                  <p className="mt-3 text-sm">{line.balance > 0 ? `You owe ${line.name}` : `${line.name} owes you`}</p>
                  <p className={`font-mono text-2xl font-bold tabular-nums ${line.balance < 0 ? "text-accent-text" : ""}`}>{money(line.balance)}</p>
                  {line.balance < 0 && <p className="mt-2 text-xs font-semibold underline">Record a Repayment</p>}
                </button>
              </li>
            ))}
          </ul>
          {settledLine && <p className="mt-3 text-sm text-muted">✓ {settledLine}</p>}
        </>
      ) : (
        <ul className="mt-4 space-y-2">
          {EXPENSES.map((e) => (
            <ExpenseCardA key={e.id} expense={e} />
          ))}
        </ul>
      )}

      <button type="button" className={`${primaryButton} mt-6 w-full`} onClick={() => setAdding(true)}>
        + Add an Expense you paid
      </button>
    </>
  );
}

/** One person's page: the line, the Expenses behind it, and Record a Repayment at the bottom. */
function PersonPage({ line, onBack }: { line: Line; onBack: () => void }) {
  const shared = EXPENSES.filter((e) => e.payerId === line.travelerId || (e.payerId === ME && e.shares?.some((s) => s.name === line.name)));
  return (
    <>
      <button type="button" className={textButton} onClick={onBack}>
        ‹ Everyone
      </button>
      <div className="mt-2 flex items-center gap-4 rounded-3xl bg-white p-5">
        <Avatar name={line.name} large />
        <div>
          <p className="text-sm">{line.balance > 0 ? `You owe ${line.name}` : `${line.name} owes you`}</p>
          <p className="font-mono text-4xl font-bold tabular-nums">{money(line.balance)}</p>
        </div>
      </div>
      <p className={`mt-6 ${label}`}>What makes it up</p>
      <ul className="mt-2 divide-y divide-line rounded-2xl bg-white text-sm">
        {shared.map((e) => {
          const theirs = e.payerId === line.travelerId;
          const amount = theirs ? e.myShare ?? 0 : e.shares?.find((s) => s.name === line.name)?.amount ?? 0;
          return (
            <li key={e.id} className="flex justify-between gap-3 px-4 py-3">
              <span>
                {e.description}
                <span className="block text-xs text-muted">{theirs ? `${line.name} paid, your Share` : `You paid, ${line.name}'s Share`}</span>
              </span>
              <span className="font-mono tabular-nums">
                {theirs ? "+" : "−"}
                {money(amount)}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-6">
        {line.balance < 0 ? (
          <div className="rounded-3xl bg-white p-5">
            <h3 className="font-bold">Record a Repayment from {line.name}</h3>
            <RepaymentForm line={line} onDone={onBack} />
          </div>
        ) : line.travelerId === CONDUCTOR ? (
          <section className="rounded-3xl bg-brand p-5 text-white">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/70">How to pay {line.name}</h3>
            <p className="mt-2 text-sm">{HOW_TO_PAY}</p>
          </section>
        ) : (
          <p className={hint}>{line.name} records it when you pay them back.</p>
        )}
      </div>
    </>
  );
}

/** Add Expense in three short steps: how much and what, who's in, then the rest. */
function AddExpenseSteps({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(1);
  return (
    <div className="rounded-3xl bg-white p-5">
      <div className="flex items-center justify-between">
        <button type="button" className={textButton} onClick={step === 1 ? onDone : () => setStep(step - 1)}>
          ‹ {step === 1 ? "Cancel" : "Back"}
        </button>
        <p className={label}>Step {step} of 3</p>
      </div>
      {step === 1 && (
        <>
          <label className={`${fieldLabel} mt-4`}>
            How much did you pay?
            <input className={`${input} py-4 text-center font-mono text-4xl`} inputMode="decimal" placeholder="0.00" autoFocus />
          </label>
          <label className={`${fieldLabel} mt-4`}>
            For what?
            <input className={input} placeholder="Dinner at Time Out Market" />
          </label>
          <CategoryChips />
        </>
      )}
      {step === 2 && <SplitFields />}
      {step === 3 && (
        <>
          <label className={`${fieldLabel} mt-4`}>
            Date
            <input type="date" className={input} defaultValue="2027-06-05" />
          </label>
          <PrivateNote />
        </>
      )}
      <button
        type="button"
        className={`${primaryButton} mt-6 w-full`}
        onClick={step < 3 ? () => setStep(step + 1) : () => (notSaved("save this Expense"), onDone())}
      >
        {step < 3 ? "Next" : "Save Expense"}
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- shared by the variants */

/** The Traveler's Add Expense fields, all on one form (A and B). */
function AddExpenseFields({ onDone }: { onDone: () => void }) {
  return (
    <form
      className="mt-3 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        notSaved("save this Expense");
        onDone();
      }}
    >
      <label className={fieldLabel}>
        Description
        <input className={input} placeholder="Dinner at Time Out Market" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={fieldLabel}>
          Amount (USD)
          <input className={`${input} font-mono`} inputMode="decimal" placeholder="0.00" />
        </label>
        <label className={fieldLabel}>
          Date
          <input type="date" className={input} defaultValue="2027-06-05" />
        </label>
      </div>
      <CategoryChips />
      <SplitFields />
      <PrivateNote />
      <div className="flex items-center gap-2">
        <button type="submit" className={primaryButton}>
          Save Expense
        </button>
        <button type="button" className={textButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CategoryChips() {
  const [category, setCategory] = useState("Food");
  return (
    <fieldset className="mt-4">
      <legend className={fieldLabel}>Category</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategory(c)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${c === category ? "border-brand bg-brand text-white" : "border-line bg-white"}`}
          >
            {c}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function SplitFields() {
  const [how, setHow] = useState<"even" | "custom">("even");
  const [ticked, setTicked] = useState<string[]>(ROSTER.map((t) => t.id));
  return (
    <fieldset className="mt-4">
      <legend className={fieldLabel}>Split</legend>
      <div className="mt-2 grid grid-cols-2 rounded-full bg-bg p-1 text-xs font-semibold">
        {(["even", "custom"] as const).map((h) => (
          <button key={h} type="button" onClick={() => setHow(h)} className={`rounded-full py-1.5 ${how === h ? "bg-white shadow" : "text-muted"}`}>
            {h === "even" ? "Evenly" : "Custom amounts"}
          </button>
        ))}
      </div>
      <ul className="mt-2 space-y-1">
        {ROSTER.map((t) => (
          <li key={t.id} className="flex items-center gap-3 text-sm">
            {how === "even" ? (
              <label className="flex flex-1 items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={ticked.includes(t.id)}
                  onChange={() => setTicked(ticked.includes(t.id) ? ticked.filter((x) => x !== t.id) : [...ticked, t.id])}
                />
                {t.id === ME ? "You" : t.name}
              </label>
            ) : (
              <>
                <span className="flex-1">{t.id === ME ? "You" : t.name}</span>
                <input className={`${input} mt-0 w-24 py-1.5 text-right font-mono`} inputMode="decimal" placeholder="0.00" />
              </>
            )}
          </li>
        ))}
      </ul>
      <p className={hint}>Leave yourself out if you paid for someone else.</p>
    </fieldset>
  );
}

function PrivateNote() {
  return (
    <label className={`${fieldLabel} mt-4`}>
      Private note <span className="font-normal text-muted">(only you see it)</span>
      <textarea className={input} rows={2} />
    </label>
  );
}

/** Record a Repayment, the amount filled in from the line and editable. */
function RepaymentForm({ line, onDone }: { line: Line; onDone: () => void }) {
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        notSaved(`record a Repayment from ${line.name}`);
        onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <label className={fieldLabel}>
          Amount
          <input className={`${input} font-mono`} defaultValue={(Math.abs(line.balance) / 100).toFixed(2)} inputMode="decimal" />
        </label>
        <label className={fieldLabel}>
          Date
          <input type="date" className={input} defaultValue="2027-06-05" />
        </label>
      </div>
      <label className={fieldLabel}>
        How they paid
        <input className={input} placeholder="Venmo, cash…" />
      </label>
      <div className="flex items-center gap-2">
        <button type="submit" className={primaryButton}>
          Save Repayment
        </button>
        <button type="button" className={textButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-bg font-bold ${large ? "h-12 w-12 text-lg" : "h-9 w-9 text-sm"}`}
    >
      {name[0]}
    </span>
  );
}

/** The floating bar that flips between variants: arrows, or the ← → keys. Not part of any design. */
function PrototypeSwitcher({ current, onChange }: { current: string; onChange: (key: string) => void }) {
  const at = Math.max(0, VARIANTS.findIndex((v) => v.key === current));
  const go = (step: number) => {
    const next = VARIANTS[(at + step + VARIANTS.length) % VARIANTS.length].key;
    const url = new URL(window.location.href);
    url.searchParams.set("variant", next);
    window.history.replaceState(null, "", url);
    onChange(next);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === "ArrowLeft") go(-1);
      if (event.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!import.meta.env.DEV) return null;
  return (
    <div className="fixed bottom-20 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-black px-2 py-1.5 text-sm font-semibold text-white shadow-2xl ring-2 ring-yellow-300">
      <button type="button" aria-label="Previous variant" className="px-2" onClick={() => go(-1)}>
        ←
      </button>
      <span className="px-2">
        PROTOTYPE {VARIANTS[at].key} ({VARIANTS[at].name})
      </span>
      <button type="button" aria-label="Next variant" className="px-2" onClick={() => go(1)}>
        →
      </button>
    </div>
  );
}

