import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { type Auth, previewing } from "./auth";
import { PartyCats } from "./Cat";
import { TripForm, type TripFields } from "./TripForm";
import { Dashboard } from "./Dashboard";
import { Expenses } from "./ExpenseList";
import { Forwarding } from "./Forwarding";
import { Itinerary } from "./Itinerary";
import { MyExpenses } from "./MyExpenses";
import { MyBalance } from "./MyBalance";
import { TravelerExpensesPrototype } from "./prototype155/Variants";

/** PROTOTYPE #155: on in development with ?variant= in the address. */
const PROTOTYPE_155 = import.meta.env.DEV && new URLSearchParams(window.location.search).has("variant");
import { Overview } from "./Overview";
import { Repayments } from "./RepaymentList";
import { Roster } from "./Roster";
import { Content, Tabs } from "./Shell";
import { Checklist } from "./Checklist";
import { PersonalNotes } from "./PersonalNotes";
import { SignedOut, tripApi, type TripApi, type TripCalls } from "./tripApi";
import { dateRange, type Trip } from "./trips";
import { card, fieldLabel, hint, input, label, Loading, Problem, secondaryButton } from "./ui";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ok"; trip: Trip };

/** The Traveler the Conductor is previewing the Trip as. Kept in memory only: a reload ends it. */
type Preview = { travelerId: string; name: string };

type TripViewProps = {
  auth: Auth;
  tripId: string;
  onSignedOut: () => void;
  onChanged: (trip: Trip) => void;
  /** Told when a preview starts or ends (and that it ended, if this Trip is closed mid-preview). */
  onPreviewing: (previewing: boolean) => void;
  /** Switching Trips and starting a new one, from Home. */
  tripControls: ReactNode;
  /** Makes the Trip client from a sign-in: tripApi, or in tests the in-memory one (test/memoryTripApi.ts). */
  client?: (auth: Auth) => TripApi;
};

/**
 * One Trip. A Traveler gets it as Home, Itinerary and Expenses tabs; its Conductor, who is on the
 * Trip too, gets the same three plus Repayments and Trip (the Conductor's admin). Everyone's Home
 * opens with the party cats, then the Overview (where the Trip stands today) and their own notes and
 * Checklist. Money is on Expenses: a Traveler's Balance, or the Conductor's Dashboard of the Trip's totals.
 * The Conductor can also preview it as any Traveler: the same screens that
 * Traveler gets, fed by the API's answers for them, with every write refused.
 */
export function TripView(props: TripViewProps) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const { onPreviewing } = props;
  useEffect(() => {
    onPreviewing(preview !== null);
    return () => onPreviewing(false);
  }, [preview, onPreviewing]);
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
  client = tripApi,
}: TripViewProps & {
  /** During a preview, the previewed Traveler's: see previewing in auth.ts. */
  auth: Auth;
  onPreview: (preview: Preview) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  // Built once, and handed to every screen: they ask the API only through it.
  const api = useMemo(() => client(auth).trip(tripId), [client, auth, tripId]);
  /** Counts changes to Expenses and Repayments: the Dashboard loads again after each. */
  const [moneyChanges, setMoneyChanges] = useState(0);
  const moneyChanged = useCallback(() => setMoneyChanges((n) => n + 1), []);
  /** Counts the Conductor's changes to Stops and Plans: Home's Overview loads again after each. */
  const [itineraryChanges, setItineraryChanges] = useState(0);
  /**
   * The open tab (null for the first), the Traveler chip on the Conductor's Repayments tab (null for All) and the Stop
   * page open on the Itinerary tab (null for the list): kept here so Home and the Dashboard can open them.
   */
  const [tab, setTab] = useState<string | null>(PROTOTYPE_155 ? "Expenses" : null);
  const [repaymentsOf, setRepaymentsOf] = useState<string | null>(null);
  const [stopShown, setStopShown] = useState<string | null>(null);
  const openStop = (stopId: string) => {
    setStopShown(stopId);
    setTab("Itinerary");
  };

  useEffect(() => {
    setState({ kind: "loading" });
    api
      .getTrip()
      .then((trip) => setState({ kind: "ok", trip }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [api, onSignedOut]);

  if (state.kind === "loading") return <Content><Loading>Loading…</Loading></Content>;
  if (state.kind === "error") return <Content><Problem className="mt-0">Couldn't load this Trip.</Problem></Content>;

  const { trip } = state;

  if (!trip.viewer.isConductor) {
    return (
      <Content>
        <Tabs
          current={tab ?? undefined}
          onSelect={setTab}
          tabs={[
            {
              name: "Home",
              content: (
                <section aria-label="Home">
                  <PartyCats />
                  <Overview api={api} trip={trip} onSignedOut={onSignedOut} onOpenStop={openStop} />
                  <PersonalNotes api={api} target={{ on: "trip" }} on="the Trip" onSignedOut={onSignedOut} />
                  <Checklist api={api} onSignedOut={onSignedOut} />
                  {tripControls}
                </section>
              ),
            },
            {
              name: "Itinerary",
              content: (
                <Itinerary api={api} trip={trip} onSignedOut={onSignedOut} stopShown={stopShown} onShowStop={setStopShown} />
              ),
            },
            {
              name: "Expenses",
              // PROTOTYPE #155 (throwaway branch): ?variant= swaps this tab for the prototype's layouts.
              content: PROTOTYPE_155 ? (
                <TravelerExpensesPrototype />
              ) : (
                <>
                  <MyBalance api={api} trip={trip} onSignedOut={onSignedOut} />
                  <p className={`mt-6 ${hint}`}>Every amount is in {trip.currency}.</p>
                  <MyExpenses api={api} onSignedOut={onSignedOut} />
                </>
              ),
            },
          ]}
        />
      </Content>
    );
  }

  const changed = (saved: Trip) => setState({ kind: "ok", trip: saved });
  return (
    <Content>
      <Tabs
        current={tab ?? undefined}
        onSelect={setTab}
        tabs={[
          {
            name: "Home",
            // The Conductor is on the Trip too: the same Home as a Traveler's. The Checklist is also where they add Group Items.
            content: (
              <section aria-label="Home">
                <PartyCats />
                <Overview key={`overview-${itineraryChanges}`} api={api} trip={trip} onSignedOut={onSignedOut} onOpenStop={openStop} />
                <PersonalNotes api={api} target={{ on: "trip" }} on="the Trip" onSignedOut={onSignedOut} />
                <Checklist api={api} onSignedOut={onSignedOut} />
              </section>
            ),
          },
          {
              name: "Itinerary",
              content: (
                <Itinerary
                  api={api}
                  trip={trip}
                  onSignedOut={onSignedOut}
                  stopShown={stopShown}
                  onShowStop={setStopShown}
                  onChanged={() => setItineraryChanges((n) => n + 1)}
                />
              ),
            },
          {
            name: "Expenses",
            // The Trip's money on top, then every Expense. A new Dashboard after each money change, so it never shows stale figures.
            content: (
              <>
                <Dashboard
                  key={`money-${moneyChanges}`}
                  api={api}
                  trip={trip}
                  onSignedOut={onSignedOut}
                  onOpenTraveler={(travelerId) => {
                    setRepaymentsOf(travelerId);
                    setTab("Repayments");
                  }}
                />
                <div className="mt-6">
                  <Expenses api={api} trip={trip} demo={Boolean(auth.demoUsers)} onSignedOut={onSignedOut} onChanged={moneyChanged} />
                </div>
              </>
            ),
          },
          {
            name: "Repayments",
            content: (
              <Repayments
                api={api}
                trip={trip}
                onSignedOut={onSignedOut}
                onChanged={moneyChanged}
                travelerShown={repaymentsOf}
                onShowTraveler={setRepaymentsOf}
              />
            ),
          },
          {
            name: "Trip",
            content: (
              <ConductorTrip
                api={api}
                trip={trip}
                onChanged={(saved) => {
                  changed(saved);
                  onChanged(saved);
                }}
                onRosterChanged={changed}
                onPreview={onPreview}
                onSignedOut={onSignedOut}
                tripControls={tripControls}
              />
            ),
          },
        ]}
      />
    </Content>
  );
}

/**
 * The Conductor's Trip tab: who's coming (and adding or deactivating them), how to pay, email forwarding, the
 * Trip's details with Edit Trip, and Preview as Traveler. Editing shows the Trip form in place
 * of the tab, so saving comes back here.
 */
function ConductorTrip({
  api,
  trip,
  onChanged,
  onRosterChanged,
  onPreview,
  onSignedOut,
  tripControls,
}: {
  api: TripCalls;
  trip: Trip;
  /** After an edit: the Trip's name and dates are in the header too. */
  onChanged: (trip: Trip) => void;
  onRosterChanged: (trip: Trip) => void;
  onPreview: (preview: Preview) => void;
  onSignedOut: () => void;
  tripControls: ReactNode;
}) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    async function save({ name, startDate, endDate, howToPay }: TripFields) {
      const saved = await api.editTrip({ name, startDate, endDate, howToPay });
      setEditing(false);
      onChanged(saved);
    }
    return <TripForm trip={trip} onSubmit={save} onCancel={() => setEditing(false)} />;
  }

  // Everyone the Conductor can preview as: every Traveler but themselves, deactivated ones too (they can still sign in).
  const previewable = (trip.travelers ?? []).filter((t) => !t.isConductor);

  return (
    <>
      <Roster api={api} trip={trip} onChanged={onRosterChanged} />

      <HowToPay howToPay={trip.howToPay} />

      <Forwarding api={api} onSignedOut={onSignedOut} />

      <section className={`mt-4 ${card} text-sm`}>
        <h2 className={label}>Dates</h2>
        <p className="mt-1 font-semibold">{dateRange(trip.startDate, trip.endDate)}</p>
        <h2 className={`mt-3 ${label}`}>Currency</h2>
        <p className="mt-1 font-semibold">{trip.currency}</p>
        <button type="button" onClick={() => setEditing(true)} className={`mt-4 w-full ${secondaryButton}`}>
          Edit Trip
        </button>
      </section>

      {previewable.length > 0 && (
        <section className={`mt-4 ${card}`}>
          <label className={fieldLabel}>
            Preview as
            <select
              aria-describedby="preview-help"
              value=""
              onChange={(event) => {
                const traveler = previewable.find((t) => t.id === event.target.value);
                if (traveler) onPreview({ travelerId: traveler.id, name: traveler.name });
              }}
              className={input}
            >
              <option value="">Choose a Traveler</option>
              {previewable.map((traveler) => (
                <option key={traveler.id} value={traveler.id}>
                  {traveler.name}
                </option>
              ))}
            </select>
          </label>
          <p id="preview-help" className={hint}>
            See exactly what they see, before you invite them. Nothing can be changed in a preview.
          </p>
        </section>
      )}

      {tripControls}
    </>
  );
}

/** How Travelers should pay the Conductor back: the dark card a Traveler sees on their Expenses tab. */
function HowToPay({ howToPay }: { howToPay: string }) {
  return (
    <section aria-labelledby="how-to-pay" className="mt-4 rounded-3xl bg-brand p-5 text-white">
      <h2 id="how-to-pay" className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/70">
        How to pay
      </h2>
      <p className="mt-2 whitespace-pre-wrap text-sm">{howToPay || "Not set yet."}</p>
    </section>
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
