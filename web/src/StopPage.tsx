import { type FormEvent, type ReactNode, useId, useState } from "react";
import { apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { EmptyCat } from "./Cat";
import { PersonalNotes } from "./PersonalNotes";
import { PlanDays, Price } from "./PlanDays";
import type { Day } from "./plans";
import { type GroupDetails, mapLink, type Stop } from "./stops";
import { dateRange, formatTime } from "./trips";
import { card, fieldLabel, hint, input, label, primaryButton, Problem, smallButton, textButton } from "./ui";

/**
 * One Stop's page: its Group Details, the same for everyone on the Trip, showing only the fields
 * filled in, then its Cost, then its Plans by day, and at the bottom each person's own Personal Note
 * on the Stop and the others' Shared ones (ADR 0009). The address opens a map and the Wi-Fi password
 * copies with a tap. Only the Conductor can edit the Group Details (canChange), which swaps them for
 * their form; Plans are changed from the Itinerary tab. The Cost is a linked Expense's total and the
 * viewer's Share, shown when the API sends it (never to a Traveler with no Share in it).
 */
export function StopPage({
  auth,
  path,
  stop,
  days,
  canChange,
  onSaved,
  onBack,
  onSignedOut,
}: {
  auth: Auth;
  /** The Stop's API path, like /api/trips/europe/stops/lisbon. */
  path: string;
  stop: Stop;
  /** The Stop's Plans by day (plans.ts works out which ones are its). */
  days: Day[];
  canChange: boolean;
  onSaved: (stop: Stop) => void;
  onBack: () => void;
  onSignedOut: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const headingId = useId();
  const plansHeadingId = useId();
  const costHeadingId = useId();

  async function save(details: GroupDetails) {
    try {
      onSaved(await apiSend<Stop>(auth, "PUT", `${path}/group-details`, details));
      setEditing(false);
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      throw error;
    }
  }

  return (
    <section aria-labelledby={headingId}>
      <button type="button" onClick={onBack} className={`mb-3 ${smallButton}`}>
        ← All Stops
      </button>
      <h3 id={headingId} className="text-xl font-bold">
        {stop.name}
      </h3>
      <p className="text-sm text-muted">{dateRange(stop.arrivalDate, stop.departureDate)}</p>
      {editing ? (
        <GroupDetailsForm initial={stop.groupDetails} onSubmit={save} onCancel={() => setEditing(false)} />
      ) : (
        <>
          <GroupDetailsShown details={stop.groupDetails} />
          {canChange && (
            <button type="button" onClick={() => setEditing(true)} className={`mt-4 w-full ${primaryButton}`}>
              Edit Group Details
            </button>
          )}
        </>
      )}
      {stop.expense && (
        <section aria-labelledby={costHeadingId} className={`mt-4 text-sm ${card}`}>
          <h4 id={costHeadingId} className={label}>
            Cost
          </h4>
          <p className="mt-1 font-semibold">{stop.expense.description}</p>
          <Price price={stop.expense} />
        </section>
      )}
      <section aria-labelledby={plansHeadingId} className={`mt-4 ${card}`}>
        <h4 id={plansHeadingId} className={label}>
          Plans
        </h4>
        {days.length === 0 ? <p className="mt-2 text-sm text-muted">No Plans yet.</p> : <div className="mt-2"><PlanDays days={days} /></div>}
      </section>
      <PersonalNotes auth={auth} path={`${path}/notes`} on="this Stop" heading="h4" onSignedOut={onSignedOut} />
    </section>
  );
}

/** The filled-in Group Details, or the greyed-out cat when there are none. */
function GroupDetailsShown({ details }: { details: GroupDetails }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const { lodgingName, address, checkIn, checkOut, wifiName, wifiPassword, notes } = details;
  if (!Object.values(details).some(Boolean)) return <EmptyCat>No Group Details yet.</EmptyCat>;

  async function copy(password: string) {
    try {
      await navigator.clipboard.writeText(password);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <dl className={`mt-4 space-y-3 text-sm ${card}`}>
      {lodgingName && <Detail term="Lodging">{lodgingName}</Detail>}
      {address && (
        <Detail term="Address">
          <a href={mapLink(address)} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand underline">
            {address}
          </a>
        </Detail>
      )}
      {checkIn && <Detail term="Check-in">{formatTime(checkIn)}</Detail>}
      {checkOut && <Detail term="Check-out">{formatTime(checkOut)}</Detail>}
      {wifiName && <Detail term="Wi-Fi name">{wifiName}</Detail>}
      {wifiPassword && (
        <Detail term="Wi-Fi password">
          <div className="flex items-center gap-2">
            <span className="flex-1 break-all font-mono">{wifiPassword}</span>
            <button type="button" onClick={() => copy(wifiPassword)} className={`shrink-0 ${smallButton}`}>
              Copy
            </button>
          </div>
          {copied && (
            <p role="status" className={hint}>
              {copied === "yes" ? "Copied." : "Couldn't copy. Select the password and copy it instead."}
            </p>
          )}
        </Detail>
      )}
      {notes && (
        <Detail term="Group notes">
          <p className="whitespace-pre-wrap">{notes}</p>
        </Detail>
      )}
    </dl>
  );
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className={label}>{term}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

/** Edit every Group Details field at once. All are optional; the API keeps only the ones filled in. */
function GroupDetailsForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: GroupDetails;
  onSubmit: (details: GroupDetails) => Promise<void>;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: keyof GroupDetails) => String(fields.get(name) ?? "").trim();
    setProblem(null);
    setBusy(true);
    try {
      await onSubmit({
        lodgingName: text("lodgingName"),
        address: text("address"),
        checkIn: text("checkIn"),
        checkOut: text("checkOut"),
        wifiName: text("wifiName"),
        wifiPassword: text("wifiPassword"),
        notes: text("notes"),
      });
    } catch (error) {
      if (!(error instanceof SignedOut)) {
        setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      }
      setBusy(false);
    }
  }

  const field = (name: keyof GroupDetails, text: string, props: { maxLength?: number; type?: string; placeholder?: string }) => (
    <label className={`mt-4 ${fieldLabel}`}>
      {text}
      <input name={name} defaultValue={initial[name]} autoComplete="off" className={input} {...props} />
    </label>
  );

  return (
    <form onSubmit={submit} aria-labelledby={headingId} className={`mt-4 ${card}`}>
      <h4 id={headingId} className="text-lg font-bold">
        Edit Group Details
      </h4>
      <p className={hint}>Fill in only what the group needs. Everyone on the Trip sees these.</p>
      {field("lodgingName", "Lodging name", { maxLength: 100, placeholder: "Casa Azul" })}
      {field("address", "Address", { maxLength: 300 })}
      <div className="flex gap-3">
        <div className="flex-1">{field("checkIn", "Check-in", { type: "time" })}</div>
        <div className="flex-1">{field("checkOut", "Check-out", { type: "time" })}</div>
      </div>
      {field("wifiName", "Wi-Fi name", { maxLength: 100 })}
      {field("wifiPassword", "Wi-Fi password", { maxLength: 100 })}
      <label className={`mt-4 ${fieldLabel}`}>
        Group notes
        <textarea
          name="notes"
          defaultValue={initial.notes}
          maxLength={2000}
          rows={3}
          placeholder="A door code, where to meet…"
          className={input}
        />
      </label>

      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex items-center gap-2">
        <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
          Save Group Details
        </button>
        <button type="button" onClick={onCancel} className={textButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}
