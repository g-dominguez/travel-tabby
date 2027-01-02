import { useCallback, useEffect, useMemo, useState } from "react";
import { scoutBriefIds } from "./scout/access";
import { scoutApi } from "./scout/api";
import { readScoutLink, type ScoutLink } from "./scout/link";
import { sampleScoutApi } from "./scout/sample";
import { Scout } from "./scout/Scout";
import { type Mode, ModeSwitch } from "./scout/ModeSwitch";
import type { Auth } from "./auth";
import { EmptyCat } from "./Cat";
import { Content, Shell } from "./Shell";
import { TripForm, type TripFields } from "./TripForm";
import { card, fieldLabel, input, label, Loading, primaryButton, Problem, secondaryButton } from "./ui";
import { SignedOut, tripApi, type TripApi } from "./tripApi";
import { dateRange, type Trip, type TripSummary } from "./trips";
import { TripView } from "./TripView";

export type Me = { email: string; isConductor: boolean };

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ok"; me: Me; trips: TripSummary[]; openTripId: string | null; creating: boolean };

/** The signed-in home: opens on the most recent Trip, with a switcher only when there's more than one. */
export function Home({
  auth,
  scoutApiUrl,
  scoutDemo = false,
  onSignedOut,
  client = tripApi,
}: {
  auth: Auth;
  /** Travel Scout's API, on the stage Scout trusts (prod). */
  scoutApiUrl?: string;
  /** The demo: a Conductor gets a sample Scout that never calls Scout (#137). */
  scoutDemo?: boolean;
  onSignedOut: () => void;
  /** Makes the Trip client from a sign-in: tripApi, or in tests the in-memory one (test/memoryTripApi.ts). */
  client?: (auth: Auth) => TripApi;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  // Who's signed in and their Trips come through this. Each Trip builds its own, so a preview can ask as a Traveler.
  const tripClient = useMemo(() => client(auth), [client, auth]);
  // While the Conductor previews as a Traveler, the header offers no Sign out: Exit preview is the only control there.
  const [previewing, setPreviewing] = useState(false);
  // Whether to offer the Trips | Scout switch, and which side is open (#131).
  const [scout, setScout] = useState(false);
  const [mode, setMode] = useState<Mode>("Trips");
  // Scout loads the first time it's opened, then stays mounted (hidden on Trips) so switching back keeps its place.
  const [scoutOpened, setScoutOpened] = useState(false);
  // A link from one of Scout's emails (#138), read once when the signed-in home opens.
  const [link] = useState(() => readScoutLink(window.location));
  // The link Scout opens on: set only once it's known to be one of the Planner's own Briefs.
  const [openLink, setOpenLink] = useState<ScoutLink>();
  const switchTo = (next: Mode) => {
    setMode(next);
    if (next === "Scout") setScoutOpened(true);
  };

  useEffect(() => {
    Promise.all([tripClient.me(), tripClient.trips()])
      .then(([me, trips]) =>
        // The API lists Trips newest first, so the first is the most recent.
        setState({ kind: "ok", me, trips, openTripId: trips[0]?.id ?? null, creating: false }),
      )
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [tripClient, onSignedOut]);

  // Where Scout's screens get their Briefs: Scout's API, or in the demo the made-up ones bundled with the app.
  const api = useMemo(
    () => (scoutDemo ? sampleScoutApi() : scoutApiUrl ? scoutApi(auth, scoutApiUrl) : undefined),
    [auth, scoutApiUrl, scoutDemo],
  );

  // Only a Conductor, and only where the config names Scout's API, asks Scout whether they're on its list.
  // In the demo every Conductor gets the sample, and nothing asks Scout.
  // A link from Scout's emails (#138) opens Scout only on one of the Planner's own Briefs; anyone else gets
  // home as usual. Either way, once that's decided the address drops the link, so a reload doesn't reopen it.
  const loaded = state.kind === "ok";
  const isConductor = loaded && state.me.isConductor;
  useEffect(() => {
    if (!loaded) return;
    const forgetLink = () => link && window.history.replaceState(window.history.state, "", window.location.pathname);
    if (isConductor && scoutDemo) setScout(true);
    if (!isConductor || !scoutApiUrl || scoutDemo) {
      forgetLink();
      return;
    }
    let current = true;
    scoutBriefIds(auth, scoutApiUrl).then((briefs) => {
      if (!current) return;
      setScout(briefs !== null);
      if (link && briefs?.includes(link.briefId)) {
        setOpenLink(link);
        setMode("Scout");
        setScoutOpened(true);
      }
      forgetLink();
    });
    return () => {
      current = false;
    };
  }, [auth, scoutApiUrl, scoutDemo, loaded, isConductor, link]);

  // The header shows the Trip's name and dates from this list, so an edit updates them here too.
  const onTripChanged = useCallback(
    ({ id, name, startDate, endDate }: Trip) =>
      setState((s) =>
        s.kind === "ok"
          ? { ...s, trips: s.trips.map((t) => (t.id === id ? { ...t, name, startDate, endDate } : t)) }
          : s,
      ),
    [],
  );

  async function signOut() {
    // Signing back in takes a new code from email, so a stray tap mustn't be enough (#47).
    if (!window.confirm("Sign out of Travel Tabby? You'll need a new code from your email to sign back in.")) return;
    await auth.signOut();
    onSignedOut();
  }

  async function create(fields: TripFields) {
    const trip = await tripClient.createTrip(fields);
    setState((s) => (s.kind === "ok" ? { ...s, trips: [trip, ...s.trips], openTripId: trip.id, creating: false } : s));
  }

  if (state.kind !== "ok") {
    return (
      <Shell title="Travel Tabby">
        <Content>
          {state.kind === "loading" && <Loading>Loading…</Loading>}
          {state.kind === "error" && <Problem className="mt-0">Travel Tabby isn't reachable right now.</Problem>}
        </Content>
      </Shell>
    );
  }

  const setOk = (change: Partial<Extract<State, { kind: "ok" }>>) =>
    setState((s) => (s.kind === "ok" ? { ...s, ...change } : s));
  const open = state.creating ? undefined : state.trips.find((t) => t.id === state.openTripId);

  // Switching Trips and starting a new one: shown at the bottom of a Traveler's Home and on the Conductor's Trip tab, or alone if there's no Trip.
  const switcher = state.trips.length > 1;
  const newTrip = state.me.isConductor && (
    <button
      type="button"
      onClick={() => setOk({ creating: true })}
      className={`w-full ${state.trips.length === 0 ? primaryButton : secondaryButton}`}
    >
      {state.trips.length === 0 ? "Create a Trip" : "New Trip"}
    </button>
  );
  const tripControls = (switcher || newTrip) && (
    <section aria-labelledby="your-trips" className={`mt-4 ${card}`}>
      <h2 id="your-trips" className={label}>
        Your Trips
      </h2>
      {switcher && (
        <label className={`mt-3 ${fieldLabel}`}>
          Trip
          <select
            value={state.openTripId ?? ""}
            onChange={(event) => setOk({ openTripId: event.target.value })}
            className={input}
          >
            {state.trips.map((trip) => (
              <option key={trip.id} value={trip.id}>
                {trip.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {newTrip && <div className={switcher ? "mt-4" : "mt-3"}>{newTrip}</div>}
    </section>
  );

  const trips = state.creating ? (
    <Content>
      <TripForm onSubmit={create} onCancel={() => setOk({ creating: false })} />
    </Content>
  ) : open ? (
    <TripView
      // A new TripView per Trip, so switching Trips also ends any preview.
      key={open.id}
      auth={auth}
      tripId={open.id}
      onSignedOut={onSignedOut}
      onChanged={onTripChanged}
      onPreviewing={setPreviewing}
      tripControls={tripControls}
      client={client}
    />
  ) : (
    <Content>
      <EmptyCat>No Trips yet.</EmptyCat>
      {newTrip && <div className="mt-6">{newTrip}</div>}
    </Content>
  );
  const inScout = scout && mode === "Scout";
  return (
    <Shell
      title={inScout ? "Travel Scout" : (open?.name ?? "Travel Tabby")}
      subtitle={inScout ? "Award and cash flight searches" : open && dateRange(open.startDate, open.endDate)}
      email={state.me.email}
      onSignOut={previewing ? undefined : signOut}
      beside={scout && !previewing && <ModeSwitch mode={mode} onChange={switchTo} />}
    >
      {scout && api ? (
        <>
          <div hidden={!inScout}>{scoutOpened && <Scout api={api} sample={scoutDemo} link={openLink} />}</div>
          <div hidden={inScout}>{trips}</div>
        </>
      ) : (
        trips
      )}
    </Shell>
  );
}
