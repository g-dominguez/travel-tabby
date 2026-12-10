import { useEffect, useMemo, useState } from "react";
import { apiGet, apiSend, previewing, SignedOut } from "./api";
import type { Auth } from "./auth";
import { TripForm, type TripFields } from "./TripForm";
import { Dashboard } from "./Dashboard";
import { Expenses, MyExpenses } from "./ExpenseList";
import { MyBalance } from "./MyBalance";
import { Repayments } from "./RepaymentList";
import { Roster } from "./Roster";
import { dateRange, type Trip } from "./trips";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ok"; trip: Trip; editing: boolean };

/** The Traveler the Conductor is previewing the Trip as. Kept in memory only: a reload ends it. */
type Preview = { travelerId: string; name: string };

/**
 * One Trip: its details and roster, and an Edit button for its Conductor.
 * The Conductor can also preview it as any Traveler: the same screens that
 * Traveler gets, fed by the API's answers for them, with every write refused.
 */
export function TripView(props: {
  auth: Auth;
  tripId: string;
  onSignedOut: () => void;
  onChanged: (trip: Trip) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  // Everything in the Trip asks the API through this: during a preview, as the previewed Traveler.
  const viewAuth = useMemo(
    () => (preview ? previewing(props.auth, preview.travelerId) : props.auth),
    [props.auth, preview],
  );
  return (
    <>
      {/* Outside the Trip's content, so it stays put (and Exit works) while the preview loads. */}
      {preview && <PreviewBanner name={preview.name} onExit={() => setPreview(null)} />}
      {/* Starting or leaving a preview starts the Trip's screens afresh: one person's screens never ask as another. */}
      <TripContent key={preview?.travelerId ?? ""} {...props} auth={viewAuth} onPreview={setPreview} />
    </>
  );
}

function TripContent({
  auth,
  tripId,
  onSignedOut,
  onChanged,
  onPreview,
}: {
  /** During a preview, the previewed Traveler's: see previewing in api.ts. */
  auth: Auth;
  tripId: string;
  onSignedOut: () => void;
  onChanged: (trip: Trip) => void;
  onPreview: (preview: Preview) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    setState({ kind: "loading" });
    apiGet<Trip>(auth, `/api/trips/${tripId}`)
      .then((trip) => setState({ kind: "ok", trip, editing: false }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, tripId, onSignedOut]);

  if (state.kind === "loading") return <p role="status" className="mt-6">Loading…</p>;
  if (state.kind === "error") return <p role="alert" className="mt-6">Couldn't load this Trip.</p>;

  const { trip } = state;
  if (state.editing) {
    async function save({ name, startDate, endDate, howToPay }: TripFields) {
      const saved = await apiSend<Trip>(auth, "PATCH", `/api/trips/${trip.id}`, { name, startDate, endDate, howToPay });
      setState({ kind: "ok", trip: saved, editing: false });
      onChanged(saved);
    }
    return <TripForm trip={trip} onSubmit={save} onCancel={() => setState({ ...state, editing: false })} />;
  }

  // Everyone the Conductor can preview as: every Traveler but themselves, deactivated ones too (they can still sign in).
  const previewable = (trip.travelers ?? []).filter((t) => !t.isConductor);

  return (
    <section className="mt-6">
      <h2 className="text-xl font-semibold">{trip.name}</h2>
      <p className="text-sm text-gray-600">{dateRange(trip.startDate, trip.endDate)}</p>
      <p className="mt-1 text-xs text-gray-600">Amounts in {trip.currency}</p>

      {/* A Traveler sees how to pay inside My Balance, next to what they owe. */}
      {trip.viewer.isConductor ? (
        <>
          <Dashboard auth={auth} trip={trip} onSignedOut={onSignedOut} />
          <h3 className="mt-6 text-sm font-medium">How to pay</h3>
          <p className="mt-1 whitespace-pre-wrap">{trip.howToPay || "Not set yet."}</p>
        </>
      ) : (
        <MyBalance auth={auth} trip={trip} onSignedOut={onSignedOut} />
      )}

      <Roster
        auth={auth}
        trip={trip}
        onChanged={(changed) => setState({ kind: "ok", trip: changed, editing: false })}
      />

      {trip.viewer.isConductor ? (
        <>
          <Expenses auth={auth} trip={trip} onSignedOut={onSignedOut} />
          <Repayments auth={auth} trip={trip} onSignedOut={onSignedOut} />
        </>
      ) : (
        <MyExpenses auth={auth} trip={trip} onSignedOut={onSignedOut} />
      )}

      {trip.viewer.isConductor && (
        <button
          type="button"
          onClick={() => setState({ ...state, editing: true })}
          className="mt-6 rounded border border-gray-300 px-3 py-2 text-sm"
        >
          Edit Trip
        </button>
      )}

      {previewable.length > 0 && (
        <div className="mt-6">
          <label className="block text-sm font-medium">
          Preview as
          <select
            aria-describedby="preview-help"
            value=""
            onChange={(event) => {
              const traveler = previewable.find((t) => t.id === event.target.value);
              if (traveler) onPreview({ travelerId: traveler.id, name: traveler.name });
            }}
            className="mt-1 w-full rounded border border-gray-300 px-3 py-2"
          >
            <option value="">Choose a Traveler</option>
            {previewable.map((traveler) => (
              <option key={traveler.id} value={traveler.id}>
                {traveler.name}
              </option>
            ))}
          </select>
          </label>
          <p id="preview-help" className="mt-1 text-xs text-gray-600">
            See exactly what they see, before you invite them. Nothing can be changed in a preview.
          </p>
        </div>
      )}
    </section>
  );
}

/** Stays at the top of the Trip for the whole preview, with the way out. */
function PreviewBanner({ name, onExit }: { name: string; onExit: () => void }) {
  return (
    <section aria-label="Preview" className="mt-6 flex items-center gap-3 rounded border-2 border-amber-500 bg-amber-50 p-3">
      <p className="flex-1 text-sm">
        <span className="font-semibold">Previewing as {name}.</span> Read-only: this is exactly what {name} sees.
      </p>
      <button type="button" onClick={onExit} className="rounded bg-amber-600 px-3 py-2 text-sm font-medium text-white">
        Exit preview
      </button>
    </section>
  );
}
