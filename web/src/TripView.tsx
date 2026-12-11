import { type ReactNode, useEffect, useMemo, useState } from "react";
import { apiGet, apiSend, previewing, SignedOut } from "./api";
import type { Auth } from "./auth";
import { TripForm, type TripFields } from "./TripForm";
import { Dashboard } from "./Dashboard";
import { Expenses } from "./ExpenseList";
import { MyExpenses } from "./MyExpenses";
import { MyBalance } from "./MyBalance";
import { Repayments } from "./RepaymentList";
import { Roster, TravelerRoster } from "./Roster";
import { Content, label, Tabs } from "./Shell";
import { dateRange, type Trip } from "./trips";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ok"; trip: Trip; editing: boolean };

/** The Traveler the Conductor is previewing the Trip as. Kept in memory only: a reload ends it. */
type Preview = { travelerId: string; name: string };

type TripViewProps = {
  auth: Auth;
  tripId: string;
  onSignedOut: () => void;
  onChanged: (trip: Trip) => void;
  /** Switching Trips and starting a new one, from Home. */
  tripControls: ReactNode;
};

/**
 * One Trip. A Traveler gets it as Balance, Expenses and Trip tabs; its Conductor gets
 * everything on one page, with an Edit button.
 * The Conductor can also preview it as any Traveler: the same screens that
 * Traveler gets, fed by the API's answers for them, with every write refused.
 */
export function TripView(props: TripViewProps) {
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
      {/* Starting or leaving a preview starts the Trip's screens afresh: one person's screens never ask as another.
          A preview leaves out the Conductor's own Trip controls: the Traveler doesn't have them. */}
      <TripContent
        key={preview?.travelerId ?? ""}
        {...props}
        auth={viewAuth}
        tripControls={preview ? null : props.tripControls}
        onPreview={setPreview}
      />
    </>
  );
}

function TripContent({
  auth,
  tripId,
  onSignedOut,
  onChanged,
  tripControls,
  onPreview,
}: TripViewProps & {
  /** During a preview, the previewed Traveler's: see previewing in api.ts. */
  auth: Auth;
  onPreview: (preview: Preview) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    setState({ kind: "loading" });
    apiGet<Trip>(auth, `/api/trips/${tripId}`)
      .then((trip) => setState({ kind: "ok", trip, editing: false }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, tripId, onSignedOut]);

  if (state.kind === "loading") return <Content><p role="status">Loading…</p></Content>;
  if (state.kind === "error") return <Content><p role="alert">Couldn't load this Trip.</p></Content>;

  const { trip } = state;
  if (state.editing) {
    async function save({ name, startDate, endDate, howToPay }: TripFields) {
      const saved = await apiSend<Trip>(auth, "PATCH", `/api/trips/${trip.id}`, { name, startDate, endDate, howToPay });
      setState({ kind: "ok", trip: saved, editing: false });
      onChanged(saved);
    }
    return (
      <Content>
        <TripForm trip={trip} onSubmit={save} onCancel={() => setState({ ...state, editing: false })} />
      </Content>
    );
  }

  if (!trip.viewer.isConductor) {
    return (
      <Content>
        <Tabs
          tabs={[
            { name: "Balance", content: <MyBalance auth={auth} trip={trip} onSignedOut={onSignedOut} /> },
            { name: "Expenses", content: <MyExpenses auth={auth} trip={trip} onSignedOut={onSignedOut} /> },
            { name: "Trip", content: <TravelerTrip trip={trip} tripControls={tripControls} /> },
          ]}
        />
      </Content>
    );
  }

  // Everyone the Conductor can preview as: every Traveler but themselves, deactivated ones too (they can still sign in).
  const previewable = (trip.travelers ?? []).filter((t) => !t.isConductor);

  // The Conductor's Trip, on one page for now: it gets its own tabs in a later ticket.
  return (
    <Content>
      <p className="text-xs text-muted">Amounts in {trip.currency}</p>

      <Dashboard auth={auth} trip={trip} onSignedOut={onSignedOut} />
      <h3 className="mt-6 text-sm font-medium">How to pay</h3>
      <p className="mt-1 whitespace-pre-wrap">{trip.howToPay || "Not set yet."}</p>

      <Roster
        auth={auth}
        trip={trip}
        onChanged={(changed) => setState({ kind: "ok", trip: changed, editing: false })}
      />

      <Expenses auth={auth} trip={trip} onSignedOut={onSignedOut} />
      <Repayments auth={auth} trip={trip} onSignedOut={onSignedOut} />

      <button
        type="button"
        onClick={() => setState({ ...state, editing: true })}
        className="mt-6 rounded border border-line bg-white px-3 py-2 text-sm"
      >
        Edit Trip
      </button>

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
            className="mt-1 w-full rounded border border-line bg-white px-3 py-2"
          >
            <option value="">Choose a Traveler</option>
            {previewable.map((traveler) => (
              <option key={traveler.id} value={traveler.id}>
                {traveler.name}
              </option>
            ))}
          </select>
          </label>
          <p id="preview-help" className="mt-1 text-xs text-muted">
            See exactly what they see, before you invite them. Nothing can be changed in a preview.
          </p>
        </div>
      )}

      {tripControls}
    </Content>
  );
}

/** A Traveler's Trip tab: who's coming, when, and the currency every amount is in. */
function TravelerTrip({ trip, tripControls }: { trip: Trip; tripControls: ReactNode }) {
  return (
    <>
      <section aria-labelledby="travelers" className="rounded-3xl bg-white p-5">
        <h2 id="travelers" className={label}>
          Travelers
        </h2>
        <TravelerRoster trip={trip} />
      </section>
      <section className="mt-4 rounded-3xl bg-white p-5 text-sm">
        <h2 className={label}>Dates</h2>
        <p className="mt-1 font-semibold">{dateRange(trip.startDate, trip.endDate)}</p>
        <h2 className={`mt-3 ${label}`}>Currency</h2>
        <p className="mt-1 font-semibold">{trip.currency}</p>
      </section>
      {tripControls}
    </>
  );
}

/** Stays at the top of the Trip for the whole preview, with the way out. */
function PreviewBanner({ name, onExit }: { name: string; onExit: () => void }) {
  return (
    <section aria-label="Preview" className="sticky top-0 z-30 border-b-4 border-accent bg-white">
      <div className="mx-auto flex max-w-md items-center gap-3 px-5 py-3">
        <p className="flex-1 text-sm">
          <span className="font-semibold">Previewing as {name}.</span> Read-only: this is exactly what {name} sees.
        </p>
        <button type="button" onClick={onExit} className="shrink-0 rounded bg-brand px-3 py-2 text-sm font-medium text-white">
          Exit preview
        </button>
      </div>
    </section>
  );
}
