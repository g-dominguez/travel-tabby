import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import { PersonalNotes } from "./PersonalNotes";
import { PlanDays, TravelPlans } from "./PlanDays";
import { itinerary, type Plan, type PlanRequest, stopPlans } from "./plans";
import type { Stop, StopRequest } from "./stops";
import { StopPage } from "./StopPage";
import { dateRange, type Trip } from "./trips";
import { card, fieldLabel, input, Loading, primaryButton, Problem, smallButton, textButton } from "./ui";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /**
   * editing: "new" while adding a Stop, the ID of the one being edited, or null.
   * editingPlan: the same for a Plan. With neither, and no Stop page open, the list shows.
   */
  | { kind: "ok"; stops: Stop[]; plans: Plan[]; editing: string | null; editingPlan: string | null };

/**
 * The Itinerary tab: the Trip's Stops in date order, each with its Plans by day, and Travel drawn
 * between two Stops. It's the same for everyone on the Trip. A Plan stores only its date, so which
 * Stop it shows under is worked out here (plans.ts). Only the Conductor gets the controls to change
 * them (a preview shows what the Traveler sees: none). Adding or editing a Stop shows its form in
 * place of the list, and tapping a Stop opens its Stop page there, with its Group Details. Which
 * Stop page is open is kept by TripView, so Home can open one too.
 */
export function Itinerary({
  auth,
  trip,
  onSignedOut,
  stopShown,
  onShowStop,
  onChanged,
}: {
  auth: Auth;
  trip: Trip;
  onSignedOut: () => void;
  /** The ID of the Stop whose page is open, or null for the list. */
  stopShown: string | null;
  onShowStop: (stopId: string | null) => void;
  /** After a Stop or Plan is added, edited or deleted: Home and the Dashboard show them too. */
  onChanged?: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [problem, setProblem] = useState<string | null>(null);
  const headingId = useId();
  const path = `/api/trips/${trip.id}/stops`;
  const plansPath = `/api/trips/${trip.id}/plans`;
  const canChange = trip.viewer.isConductor;

  useEffect(() => {
    Promise.all([apiGet<{ stops: Stop[] }>(auth, path), apiGet<{ plans: Plan[] }>(auth, plansPath)])
      .then(([{ stops }, { plans }]) => setState({ kind: "ok", stops, plans, editing: null, editingPlan: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, plansPath, onSignedOut]);

  if (state.kind === "loading") return <Loading>Loading the itinerary…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load the itinerary.</Problem>;

  const { stops, plans, editing, editingPlan } = state;
  const show = (next: Stop[]) => {
    setState({ ...state, stops: inDateOrder(next), editing: null });
    onChanged?.();
  };

  const showPlans = (next: Plan[]) => {
    setState({ ...state, plans: next, editingPlan: null });
    onChanged?.();
  };
  const editingStop = stops.find((s) => s.id === editing);
  const planBeingEdited = plans.find((p) => p.id === editingPlan);
  const viewingStop = stops.find((s) => s.id === stopShown);

  async function save(request: StopRequest) {
    if (editingStop) {
      const saved = await apiSend<Stop>(auth, "PUT", `${path}/${editingStop.id}`, request);
      show(stops.map((s) => (s.id === saved.id ? saved : s)));
    } else {
      show([...stops, await apiSend<Stop>(auth, "POST", path, request)]);
    }
  }

  async function savePlan(request: PlanRequest) {
    try {
      if (planBeingEdited) {
        const saved = await apiSend<Plan>(auth, "PUT", `${plansPath}/${planBeingEdited.id}`, request);
        showPlans(plans.map((p) => (p.id === saved.id ? saved : p)));
      } else {
        showPlans([...plans, await apiSend<Plan>(auth, "POST", plansPath, request)]);
      }
    } catch (error) {
      if (error instanceof SignedOut) onSignedOut();
      throw error;
    }
  }

  /** Asks first, saying how many Personal Notes go with the Plan, Private ones included (ADR 0009). */
  async function removePlan(plan: Plan) {
    setProblem(null);
    try {
      const { personalNotes } = await apiGet<{ personalNotes: number }>(auth, `${plansPath}/${plan.id}/deleting`);
      if (!window.confirm(deleteWarning("Plan", plan.title, personalNotes))) return;
      await apiDelete(auth, `${plansPath}/${plan.id}`);
      showPlans(plans.filter((p) => p.id !== plan.id));
    } catch (error) {
      if (error instanceof SignedOut) return onSignedOut();
      setProblem(error instanceof Refused ? error.message : "Couldn't delete right now. Try again in a minute.");
    }
  }

  /** A Plan's Edit and Delete buttons, for the Conductor only. */
  const planControls = canChange
    ? (plan: Plan) => (
        <>
          <button
            type="button"
            aria-label={`Edit ${plan.title}`}
            onClick={() => setState({ ...state, editingPlan: plan.id })}
            className={smallButton}
          >
            Edit
          </button>
          <button type="button" aria-label={`Delete ${plan.title}`} onClick={() => removePlan(plan)} className={smallButton}>
            Delete
          </button>
        </>
      )
    : undefined;

  /** What tapping a Plan opens: your own Personal Note on it and the others' Shared ones (ADR 0009). */
  const planNotes = (plan: Plan) => (
    <PersonalNotes auth={auth} path={`${plansPath}/${plan.id}/notes`} on="this Plan" heading="h5" onSignedOut={onSignedOut} />
  );

  /** Asks first, saying how many Personal Notes go with the Stop, Private ones included (ADR 0009). */
  async function remove(stop: Stop) {
    setProblem(null);
    try {
      const { personalNotes } = await apiGet<{ personalNotes: number }>(auth, `${path}/${stop.id}/deleting`);
      if (!window.confirm(deleteWarning("Stop", stop.name, personalNotes))) return;
      await apiDelete(auth, `${path}/${stop.id}`);
      show(stops.filter((s) => s.id !== stop.id));
    } catch (error) {
      if (error instanceof SignedOut) return onSignedOut();
      setProblem(error instanceof Refused ? error.message : "Couldn't delete right now. Try again in a minute.");
    }
  }

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">
        Itinerary
      </h2>
      {viewingStop ? (
        <StopPage
          auth={auth}
          path={`${path}/${viewingStop.id}`}
          stop={viewingStop}
          days={stopPlans(viewingStop, stops, plans)}
          canChange={canChange}
          onSaved={(saved) => setState({ ...state, stops: stops.map((s) => (s.id === saved.id ? saved : s)) })}
          onBack={() => onShowStop(null)}
          onSignedOut={onSignedOut}
        />
      ) : editingPlan ? (
        <PlanForm
          key={editingPlan}
          initial={planBeingEdited}
          onSubmit={savePlan}
          onCancel={() => setState({ ...state, editingPlan: null })}
        />
      ) : editing ? (
        <StopForm
          key={editing}
          trip={trip}
          initial={editingStop}
          onSubmit={save}
          onCancel={() => setState({ ...state, editing: null })}
        />
      ) : (
        <>
          {canChange && (
            <div className="mb-4 flex gap-2">
              <button type="button" onClick={() => setState({ ...state, editing: "new" })} className={`flex-1 ${primaryButton}`}>
                Add a Stop
              </button>
              <button
                type="button"
                onClick={() => setState({ ...state, editingPlan: "new" })}
                className={`flex-1 ${primaryButton}`}
              >
                Add a Plan
              </button>
            </div>
          )}
          {problem && <Problem>{problem}</Problem>}
          {stops.length === 0 && <p className="mt-6 text-center text-sm text-muted">No Stops yet.</p>}
          <ol aria-label="Itinerary" className="mt-3 space-y-3">
            {itinerary(stops, plans).map((entry) =>
              entry.kind === "travel" ? (
                <li key={`travel-${entry.plans[0].date}`}>
                  <TravelPlans plans={entry.plans} controls={planControls} details={planNotes} />
                </li>
              ) : entry.kind === "noStop" ? (
                <li key={entry.heading} className="rounded-2xl p-4">
                  <h3 className="mb-2 text-sm font-semibold">{entry.heading}</h3>
                  <PlanDays days={entry.days} controls={planControls} details={planNotes} />
                </li>
              ) : (
                <li key={entry.stop.id}>
                  <StopCard
                    stop={entry.stop}
                    onOpen={() => onShowStop(entry.stop.id)}
                    controls={
                      canChange && (
                        <>
                          <button
                            type="button"
                            aria-label={`Edit ${entry.stop.name}`}
                            onClick={() => setState({ ...state, editing: entry.stop.id })}
                            className={smallButton}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${entry.stop.name}`}
                            onClick={() => remove(entry.stop)}
                            className={smallButton}
                          >
                            Delete
                          </button>
                        </>
                      )
                    }
                  >
                    <PlanDays days={entry.days} controls={planControls} details={planNotes} />
                  </StopCard>
                </li>
              ),
            )}
          </ol>
        </>
      )}
    </section>
  );
}

/** A Stop on the Itinerary tab: its name and dates, which open its Stop page, then its Plans. */
function StopCard({ stop, onOpen, controls, children }: { stop: Stop; onOpen: () => void; controls: ReactNode; children: ReactNode }) {
  const nameId = useId();
  return (
    <article aria-labelledby={nameId} className="rounded-2xl bg-white p-4 text-sm">
      <button type="button" onClick={onOpen} className="flex w-full items-center text-left">
        <span className="flex-1">
          <span id={nameId} className="block font-semibold">
            {stop.name}
          </span>
          <span className="block text-xs text-muted">{dateRange(stop.arrivalDate, stop.departureDate)}</span>
        </span>
        <span aria-hidden="true" className="text-lg text-muted">
          ›
        </span>
      </button>
      {controls && <div className="mt-3 flex justify-end gap-2">{controls}</div>}
      <div className="mt-3 empty:hidden">{children}</div>
    </article>
  );
}

/** "Delete the Stop London?", and with notes on it, how many go with it. */
function deleteWarning(kind: "Stop" | "Plan", name: string, personalNotes: number): string {
  const question = `Delete the ${kind} ${name}?`;
  if (personalNotes === 0) return question;
  return `${question}\n\nDeleting ${name} also deletes ${personalNotes} Personal Note${personalNotes === 1 ? "" : "s"}.`;
}

/** The order the API lists them in. Stops never overlap, so arrival dates are enough. */
function inDateOrder(stops: Stop[]): Stop[] {
  return [...stops].sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
}

/** Add a Stop, or edit one (initial). The whole Stop is sent every time; the API checks its dates and says what's wrong. */
function StopForm({
  trip,
  initial,
  onSubmit,
  onCancel,
}: {
  trip: Trip;
  initial?: Stop;
  onSubmit: (request: StopRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    setProblem(null);
    setBusy(true);
    try {
      await onSubmit({ name: text("name"), arrivalDate: text("arrivalDate"), departureDate: text("departureDate") });
    } catch (error) {
      setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby={headingId} className={card}>
      <h3 id={headingId} className="text-lg font-bold">
        {initial ? "Edit Stop" : "New Stop"}
      </h3>
      <label className={`mt-4 ${fieldLabel}`}>
        Name
        <input name="name" defaultValue={initial?.name} maxLength={100} placeholder="Lisbon" autoComplete="off" className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Arrival
        <input name="arrivalDate" type="date" defaultValue={initial?.arrivalDate} min={trip.startDate} max={trip.endDate} className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Departure
        <input name="departureDate" type="date" defaultValue={initial?.departureDate} min={trip.startDate} max={trip.endDate} className={input} />
      </label>

      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex items-center gap-2">
        <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
          Save Stop
        </button>
        <button type="button" onClick={onCancel} className={textButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Add a Plan, or edit one (initial). Only the title and date are required, and the date can fall
 * outside the Trip's dates (a meetup the day before). The time is a plain local time. The whole
 * Plan is sent every time; the API says what's wrong.
 */
function PlanForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial?: Plan;
  onSubmit: (request: PlanRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    setProblem(null);
    setBusy(true);
    try {
      await onSubmit({
        title: text("title"),
        date: text("date"),
        time: text("time"),
        place: text("place"),
        note: text("note"),
        travel: fields.get("travel") === "on",
      });
    } catch (error) {
      if (!(error instanceof SignedOut)) {
        setProblem(error instanceof Refused ? error.message : "Couldn't save right now. Try again in a minute.");
      }
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby={headingId} className={card}>
      <h3 id={headingId} className="text-lg font-bold">
        {initial ? "Edit Plan" : "New Plan"}
      </h3>
      <label className={`mt-4 ${fieldLabel}`}>
        Title
        <input name="title" defaultValue={initial?.title} maxLength={100} placeholder="Boat tour" autoComplete="off" className={input} />
      </label>
      <div className="flex gap-3">
        <label className={`mt-4 flex-1 ${fieldLabel}`}>
          Date
          <input name="date" type="date" defaultValue={initial?.date} className={input} />
        </label>
        <label className={`mt-4 flex-1 ${fieldLabel}`}>
          Time
          <input name="time" type="time" defaultValue={initial?.time} className={input} />
        </label>
      </div>
      <label className={`mt-4 ${fieldLabel}`}>
        Place
        <input name="place" defaultValue={initial?.place} maxLength={300} autoComplete="off" className={input} />
      </label>
      <label className={`mt-4 ${fieldLabel}`}>
        Note for the group
        <textarea name="note" defaultValue={initial?.note} maxLength={2000} rows={2} className={input} />
      </label>
      <label className="mt-4 flex items-center gap-2 text-sm font-semibold">
        <input name="travel" type="checkbox" defaultChecked={initial?.travel} />
        Travel (a flight or a train between Stops)
      </label>

      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex items-center gap-2">
        <button type="submit" disabled={busy} className={`flex-1 ${primaryButton}`}>
          Save Plan
        </button>
        <button type="button" onClick={onCancel} className={textButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}
