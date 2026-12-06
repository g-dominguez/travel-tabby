import { type FormEvent, useState } from "react";
import { Refused } from "./api";
import type { Trip } from "./trips";

const input = "mt-1 w-full rounded border border-gray-300 px-3 py-2";
const label = "mt-4 block text-sm font-medium";

export type TripFields = {
  name: string;
  startDate: string;
  endDate: string;
  howToPay: string;
  /** Only when creating: the Trip Currency can't change later. */
  currency?: string;
  conductorName?: string;
};

/**
 * Create a Trip (no `trip`) or edit one. The Trip Currency and the creator's
 * own name are asked for only when creating.
 */
export function TripForm({
  trip,
  onSubmit,
  onCancel,
}: {
  trip?: Trip;
  onSubmit: (fields: TripFields) => Promise<void>;
  onCancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const creating = !trip;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const fields: TripFields = {
      name: text("name"),
      startDate: text("startDate"),
      endDate: text("endDate"),
      howToPay: text("howToPay"),
    };
    if (creating) {
      fields.currency = text("currency").toUpperCase();
      fields.conductorName = text("conductorName");
    }
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit(fields);
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6">
      <h2 className="text-lg font-semibold">{creating ? "New Trip" : "Edit Trip"}</h2>
      <label className={label}>
        Trip name
        <input name="name" defaultValue={trip?.name} maxLength={100} className={input} />
      </label>
      <div className="flex gap-3">
        <label className={`${label} flex-1`}>
          Start date
          <input name="startDate" type="date" defaultValue={trip?.startDate} className={input} />
        </label>
        <label className={`${label} flex-1`}>
          End date
          <input name="endDate" type="date" defaultValue={trip?.endDate} className={input} />
        </label>
      </div>
      {creating && (
        <>
          <label className={label}>
            Currency
            <input
              name="currency"
              defaultValue="USD"
              maxLength={3}
              aria-describedby="currency-hint"
              className={`${input} uppercase`}
            />
          </label>
          <p id="currency-hint" className="mt-1 text-xs text-gray-600">
            Every amount on this Trip is in this currency. It can't be changed later.
          </p>
        </>
      )}
      <label className={label}>
        How to pay me
        <textarea name="howToPay" defaultValue={trip?.howToPay} maxLength={2000} rows={3} className={input} />
      </label>
      {creating && (
        <>
          <label className={label}>
            Your name
            <input
              name="conductorName"
              maxLength={100}
              autoComplete="given-name"
              aria-describedby="conductor-name-hint"
              className={input}
            />
          </label>
          <p id="conductor-name-hint" className="mt-1 text-xs text-gray-600">
            As Travelers will see it.
          </p>
        </>
      )}
      {problem && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="mt-4 w-full rounded bg-teal-700 px-3 py-2 font-medium text-white disabled:opacity-60"
      >
        {creating ? "Create Trip" : "Save"}
      </button>
      {onCancel && (
        <button type="button" onClick={onCancel} className="mt-3 text-sm underline">
          Cancel
        </button>
      )}
    </form>
  );
}
