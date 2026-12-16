import { type FormEvent, useEffect, useId, useState } from "react";
import { apiDelete, apiGet, apiSend, Refused, SignedOut } from "./api";
import type { Auth } from "./auth";
import type { Stop, StopRequest } from "./stops";
import { StopPage } from "./StopPage";
import { dateRange, type Trip } from "./trips";
import { card, fieldLabel, input, Loading, primaryButton, Problem, smallButton, textButton } from "./ui";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  /**
   * editing: "new" while adding a Stop, the ID of the one being edited, or null.
   * viewing: the ID of the Stop whose page is open, or null. With neither, the list shows.
   */
  | { kind: "ok"; stops: Stop[]; editing: string | null; viewing: string | null };

/**
 * The Itinerary tab: the Trip's Stops in date order, the same for everyone on the Trip.
 * Only the Conductor gets the controls to change them (a preview shows what the Traveler sees:
 * none). Adding or editing a Stop shows its form in place of the list, and tapping a Stop
 * opens its Stop page there, with its Group Details.
 */
export function Itinerary({ auth, trip, onSignedOut }: { auth: Auth; trip: Trip; onSignedOut: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [problem, setProblem] = useState<string | null>(null);
  const headingId = useId();
  const path = `/api/trips/${trip.id}/stops`;
  const canChange = trip.viewer.isConductor;

  useEffect(() => {
    apiGet<{ stops: Stop[] }>(auth, path)
      .then(({ stops }) => setState({ kind: "ok", stops, editing: null, viewing: null }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, path, onSignedOut]);

  if (state.kind === "loading") return <Loading>Loading the itinerary…</Loading>;
  if (state.kind === "error") return <Problem>Couldn't load the itinerary.</Problem>;

  const { stops, editing, viewing } = state;
  const show = (next: Stop[]) => setState({ kind: "ok", stops: inDateOrder(next), editing: null, viewing: null });

  const editingStop = stops.find((s) => s.id === editing);
  const viewingStop = stops.find((s) => s.id === viewing);

  async function save(request: StopRequest) {
    if (editingStop) {
      const saved = await apiSend<Stop>(auth, "PUT", `${path}/${editingStop.id}`, request);
      show(stops.map((s) => (s.id === saved.id ? saved : s)));
    } else {
      show([...stops, await apiSend<Stop>(auth, "POST", path, request)]);
    }
  }

  async function remove(stop: Stop) {
    if (!window.confirm(`Delete the Stop ${stop.name}?`)) return;
    setProblem(null);
    try {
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
          canChange={canChange}
          onSaved={(saved) => setState({ ...state, stops: stops.map((s) => (s.id === saved.id ? saved : s)) })}
          onBack={() => setState({ ...state, viewing: null })}
          onSignedOut={onSignedOut}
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
            <button
              type="button"
              onClick={() => setState({ ...state, editing: "new" })}
              className={`mb-4 w-full ${primaryButton}`}
            >
              Add a Stop
            </button>
          )}
          {problem && <Problem>{problem}</Problem>}
          {stops.length === 0 ? (
            <p className="mt-6 text-center text-sm text-muted">No Stops yet.</p>
          ) : (
            <ol aria-label="Stops" className="space-y-3">
              {stops.map((stop) => (
                <li key={stop.id} className="rounded-2xl bg-white p-4 text-sm">
                  <button
                    type="button"
                    onClick={() => setState({ ...state, viewing: stop.id })}
                    className="flex w-full items-center text-left"
                  >
                    <span className="flex-1">
                      <span className="block font-semibold">{stop.name}</span>
                      <span className="block text-xs text-muted">{dateRange(stop.arrivalDate, stop.departureDate)}</span>
                    </span>
                    <span aria-hidden="true" className="text-lg text-muted">
                      ›
                    </span>
                  </button>
                  {canChange && (
                    <div className="mt-3 flex justify-end gap-2">
                      <button
                        type="button"
                        aria-label={`Edit ${stop.name}`}
                        onClick={() => setState({ ...state, editing: stop.id })}
                        className={smallButton}
                      >
                        Edit
                      </button>
                      <button type="button" aria-label={`Delete ${stop.name}`} onClick={() => remove(stop)} className={smallButton}>
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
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
