import { useEffect, useId, useState } from "react";
import { apiGet, SignedOut } from "./api";
import type { Auth } from "./auth";
import { PlanRow } from "./PlanDays";
import type { Plan } from "./plans";
import type { Stop } from "./stops";
import { countdown, currentStop, localToday, tripPhase } from "./today";
import { dateRange, formatDay, type Trip } from "./trips";
import { card, label, Loading, Problem } from "./ui";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ok"; stops: Stop[]; plans: Plan[] };

/**
 * The top of the Traveler's Home and the Conductor's Dashboard (ADR 0008, issue 88): where the
 * group is and what's next, with the money just below it. Before the Trip it shows the dates and
 * a countdown, during it opens with Today, and after it shows only the dates and the Stops.
 * "Today" is the date on this phone (today.ts).
 */
export function Overview({
  auth,
  trip,
  onSignedOut,
  onOpenStop,
}: {
  auth: Auth;
  trip: Trip;
  onSignedOut: () => void;
  /** A Stop was tapped: open its Stop page. */
  onOpenStop?: (stopId: string) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const headingId = useId();
  const stopsPath = `/api/trips/${trip.id}/stops`;
  const plansPath = `/api/trips/${trip.id}/plans`;

  useEffect(() => {
    Promise.all([apiGet<{ stops: Stop[] }>(auth, stopsPath), apiGet<{ plans: Plan[] }>(auth, plansPath)])
      .then(([{ stops }, { plans }]) => setState({ kind: "ok", stops, plans }))
      .catch((error) => (error instanceof SignedOut ? onSignedOut() : setState({ kind: "error" })));
  }, [auth, stopsPath, plansPath, onSignedOut]);

  const today = localToday(new Date());
  const phase = tripPhase(trip, today);

  return (
    <section aria-labelledby={headingId} className="mb-4">
      <h2 id={headingId} className="sr-only">
        Overview
      </h2>
      {phase === "during" && state.kind === "ok" && (
        <Today today={today} stops={state.stops} plans={state.plans} onOpenStop={onOpenStop} />
      )}
      <div className={phase === "during" ? `mt-4 ${card}` : card}>
        <p className={label}>Dates</p>
        <p className="mt-1 font-semibold">{dateRange(trip.startDate, trip.endDate)}</p>
        {phase === "before" && <p className="mt-1 text-sm font-bold text-accent-text">{countdown(trip.startDate, today)}</p>}
      </div>
      {state.kind === "loading" && <Loading>Loading the itinerary…</Loading>}
      {state.kind === "error" && <Problem>Couldn't load the itinerary.</Problem>}
      {state.kind === "ok" && <StopList stops={state.stops} onOpen={onOpenStop} />}
    </section>
  );
}

/** Every Stop in date order, each opening its Stop page. */
function StopList({ stops, onOpen }: { stops: Stop[]; onOpen?: (stopId: string) => void }) {
  const headingId = useId();
  const ordered = [...stops].sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
  return (
    <div className={`mt-4 ${card}`}>
      <h3 id={headingId} className={label}>
        Stops
      </h3>
      {ordered.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No Stops yet.</p>
      ) : (
        <ol aria-label="Stops" className="mt-2 divide-y divide-line">
          {ordered.map((stop) => (
            <li key={stop.id}>
              <button type="button" onClick={() => onOpen?.(stop.id)} className="flex w-full items-center py-3 text-left text-sm">
                <span className="flex-1 font-semibold">{stop.name}</span>
                <span className="text-xs text-muted">{dateRange(stop.arrivalDate, stop.departureDate)}</span>
                <span aria-hidden="true" className="ml-2 text-lg text-muted">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Where the group is today and what's on: the Stop today falls in (its page a tap away), then today's Plans. */
function Today({
  today,
  stops,
  plans,
  onOpenStop,
}: {
  today: string;
  stops: Stop[];
  plans: Plan[];
  onOpenStop?: (stopId: string) => void;
}) {
  const headingId = useId();
  const stop = currentStop(stops, today);
  // Untimed Plans first, then by time: HH:MM text compares as times ("" comes first).
  const todays = plans.filter((p) => p.date === today).sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  return (
    <section aria-labelledby={headingId} className="rounded-3xl bg-brand p-5 text-white">
      <h3 id={headingId} className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/70">
        Today
      </h3>
      <p className="mt-1 text-sm text-white/70">{formatDay(today)}</p>
      {stop && (
        <button
          type="button"
          onClick={() => onOpenStop?.(stop.id)}
          className="mt-2 flex w-full items-center text-left text-xl font-bold"
        >
          <span className="flex-1">{stop.name}</span>
          <span aria-hidden="true" className="text-white/70">
            ›
          </span>
        </button>
      )}
      <div className="mt-3 rounded-2xl bg-white p-4 text-brand">
        {todays.length === 0 ? (
          <p className="text-sm text-muted">Nothing planned today.</p>
        ) : (
          <ul aria-label="Today's Plans" className="space-y-2">
            {todays.map((plan) => (
              <li key={plan.id}>
                <PlanRow plan={plan} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
