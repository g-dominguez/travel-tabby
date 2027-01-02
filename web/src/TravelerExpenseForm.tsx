import { type FormEvent, useState } from "react";
import { CATEGORIES, formatAmount, parseAmount, type Share, type SplitBy, type SplitRequest, type TravelerExpense, type TravelerExpenseRequest } from "./expenses";
import { customMismatch, splitRequest, useOwed } from "./split";
import { localToday } from "./today";
import { Refused } from "./tripApi";
import type { Trip } from "./trips";
import { card, fieldLabel, hint, input, label, Problem, primaryButton, textButton } from "./ui";

type Step = 1 | 2 | 3;

/**
 * A Traveler's Add Expense, for something they paid (ADR 0012), in three short steps: how much and
 * what for, then who it's for, then when and a private note. Editing one they paid uses the same
 * steps, filled in, with its saved Shares as custom amounts. The Payer is always whoever saves it,
 * so there's no "paid by" to choose, and no booking reference or Stop link: those are the Conductor's.
 */
export function TravelerExpenseForm({
  trip,
  initial,
  splitOf,
  onSubmit,
  onCancel,
}: {
  trip: Trip;
  initial?: TravelerExpense;
  /** Asks the API what each person would owe, saving nothing. */
  splitOf: (request: SplitRequest) => Promise<Share[]>;
  onSubmit: (request: TravelerExpenseRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const you = trip.viewer.travelerId;
  const saved = new Map(initial?.shares.map((s) => [s.travelerId, s.amount]));
  // New Shares only go to people on the roster (active); someone deactivated keeps a Share they already had.
  const choosable = [
    ...trip.roster,
    ...(initial?.shares ?? []).filter((s) => !trip.roster.some((t) => t.id === s.travelerId)).map((s) => ({ id: s.travelerId, name: s.name })),
  ];
  const [step, setStep] = useState<Step>(1);
  const [total, setTotal] = useState(initial ? formatAmount(initial.total) : "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [category, setCategory] = useState(initial?.category ?? "Food");
  const [included, setIncluded] = useState(() => new Set(initial ? saved.keys() : choosable.map((t) => t.id)));
  const [custom, setCustom] = useState(Boolean(initial));
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries([...saved].map(([id, amount]) => [id, formatAmount(amount)])),
  );
  const [dateCharged, setDateCharged] = useState(initial?.dateCharged ?? localToday(new Date()));
  const [privateNote, setPrivateNote] = useState(initial?.privateNote ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cents = parseAmount(total);
  const sharers = choosable.filter((t) => included.has(t.id));
  const mismatch = custom ? customMismatch(cents, sharers.map((t) => parseAmount(amounts[t.id] ?? ""))) : null;
  const request = mismatch ? null : splitRequest(cents, sharers, custom ? amounts : null);
  const owed = useOwed(request && initial ? { ...request, expenseId: initial.id } : request, splitOf);
  const nameOf = (id: string, name: string) => (id === you ? "You" : name);
  const title = initial ? "Edit Expense" : "Add an Expense you paid";

  /** The split as the API takes it, or why it can't be sent yet. */
  function split(): SplitBy | string {
    if (sharers.length === 0) return "Tick who it's for";
    if (!custom) return { evenAmong: sharers.map((t) => t.id) };
    const shares = [];
    for (const t of sharers) {
      const amount = parseAmount(amounts[t.id] ?? "");
      if (amount === null) return `${t.id === you ? "Your" : `${t.name}'s`} amount must be an amount like 12.50`;
      shares.push({ travelerId: t.id, amount });
    }
    return mismatch ?? { shares };
  }

  function goOn() {
    if (step === 1) {
      if (cents === null || cents <= 0) return setProblem("Amount must be an amount like 12.50");
      if (!description.trim()) return setProblem("Say what it was for");
    }
    if (step === 2) {
      const chosen = split();
      if (typeof chosen === "string") return setProblem(chosen === mismatch ? null : chosen);
    }
    setProblem(null);
    setStep((step + 1) as Step);
  }

  function back() {
    setProblem(null);
    if (step === 1) onCancel();
    else setStep((step - 1) as Step);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < 3) return goOn();
    const chosen = split();
    if (typeof chosen === "string" || cents === null) return;
    setProblem(null);
    setBusy(true);
    try {
      await onSubmit({ description: description.trim(), total: cents, category, dateCharged, privateNote: privateNote.trim(), ...chosen });
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      setBusy(false);
    }
  }

  function toggle(id: string) {
    const next = new Set(included);
    if (!next.delete(id)) next.add(id);
    setIncluded(next);
  }

  return (
    <form aria-label={title} onSubmit={submit} className={card}>
      <div className="flex items-center justify-between">
        <button type="button" onClick={back} className={`-ml-3 ${textButton}`}>
          ‹ {step === 1 ? "Cancel" : "Back"}
        </button>
        <p className={label}>Step {step} of 3</p>
      </div>
      <h3 className="mt-2 text-lg font-bold">{title}</h3>

      {step === 1 && (
        <>
          <label className={`mt-4 ${fieldLabel}`}>
            How much did you pay?
            <input
              value={total}
              onChange={(event) => setTotal(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              className={`${input} py-4 text-center font-mono text-4xl tabular-nums`}
            />
          </label>
          <p className={hint}>In {trip.currency}, at what your card charged.</p>
          <label className={`mt-4 ${fieldLabel}`}>
            What was it for?
            <input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={200} className={input} />
          </label>
          <fieldset className="mt-4">
            <legend className={fieldLabel}>Category</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {CATEGORIES.map((name) => (
                <label
                  key={name}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${
                    category === name ? "border-brand bg-brand text-white" : "border-line bg-white"
                  }`}
                >
                  <input type="radio" name="category" value={name} checked={category === name} onChange={() => setCategory(name)} className="sr-only" />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}

      {step === 2 && (
        <fieldset className="mt-4">
          <legend className={label}>Who it's for</legend>
          {choosable.map((t) => (
            <div key={t.id} className="mt-2 flex min-h-10 items-center gap-2 text-sm">
              <label className="flex flex-1 items-center gap-3">
                <input type="checkbox" checked={included.has(t.id)} onChange={() => toggle(t.id)} className="h-5 w-5 accent-brand" />
                {nameOf(t.id, t.name)}
              </label>
              {custom && included.has(t.id) && (
                <input
                  aria-label={`Amount for ${nameOf(t.id, t.name)}`}
                  value={amounts[t.id] ?? ""}
                  onChange={(event) => setAmounts({ ...amounts, [t.id]: event.target.value })}
                  inputMode="decimal"
                  autoComplete="off"
                  className="w-28 rounded-xl border border-line bg-white px-3 py-2 text-right font-mono tabular-nums focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
              )}
            </div>
          ))}
          <label className="mt-3 flex items-center gap-3 text-sm font-semibold">
            <input type="checkbox" checked={custom} onChange={() => setCustom(!custom)} className="h-5 w-5 accent-brand" />
            Custom amounts
          </label>
          <p className={hint}>
            {custom
              ? "Set what each person ticked owes. Together they must add up to the total."
              : "Split evenly among everyone ticked. Leave yourself out if you paid for someone else."}
          </p>
          {mismatch && <Problem className="mt-2">{mismatch}</Problem>}
          {owed && <p className={`mt-2 ${hint}`}>{owed.map((s) => `${nameOf(s.travelerId, s.name)} ${formatAmount(s.amount)}`).join(" · ")}</p>}
        </fieldset>
      )}

      {step === 3 && (
        <>
          <label className={`mt-4 ${fieldLabel}`}>
            Date paid
            <input type="date" value={dateCharged} onChange={(event) => setDateCharged(event.target.value)} className={input} />
          </label>
          <label className={`mt-4 ${fieldLabel}`}>
            Private note (only you see this)
            <textarea value={privateNote} onChange={(event) => setPrivateNote(event.target.value)} maxLength={2000} rows={2} className={input} />
          </label>
        </>
      )}

      {problem && <Problem>{problem}</Problem>}
      <button type="submit" disabled={busy} className={`mt-6 w-full ${primaryButton}`}>
        {step < 3 ? "Next" : "Save Expense"}
      </button>
    </form>
  );
}
