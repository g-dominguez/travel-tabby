/*
 * A Cash Brief's Proposals (ported from Scout's web/src/CashProposals.tsx): the Cheapest pick, the same
 * day chips as award Proposals (the departure date), then that day's kept fares per cabin, first-choice
 * cabin first, cheapest first, as Scout sent them. Each fare links to its Google Flights search (only if
 * it's an https address); Scout never books.
 */
import { useState } from "react";
import { card, hint, label, smallButton } from "../ui";
import type { CashDay, CashProposal, CheapestPick } from "./api";
import { dayLabel, money, shortDate } from "./format";
import { DayChips } from "./Proposals";
import { SafeLink } from "./SafeLink";

export function CashProposals(props: {
  days: CashDay[];
  pick: CheapestPick | null;
  /** From a link in Scout's emails (#138): the day to choose, if the Brief has fares that day. */
  startDay?: string;
}) {
  const { days } = props;
  const [day, setDay] = useState((days.find((d) => d.day === props.startDay) ?? days[0])?.day);

  if (days.length === 0) {
    return (
      <section aria-label="Proposals">
        <p className={hint}>No Proposals yet. They show here once a search finds fares.</p>
      </section>
    );
  }

  const selected = days.find((d) => d.day === day) ?? days[0];
  return (
    <section aria-label="Proposals">
      <Cheapest days={days} pick={props.pick} />
      <DayChips
        days={days.map((d) => {
          const fares = d.cabins.reduce((n, c) => n + c.proposals.length, 0);
          return { day: d.day, count: `${fares} ${fares === 1 ? "fare" : "fares"}` };
        })}
        selected={selected.day}
        choose={setDay}
      />
      {selected.cabins.map((c) => (
        <section key={c.cabin} aria-label={c.cabin} className="mt-4">
          <h3 className="font-bold">
            {capitalized(c.cabin)}
            {c.proposals[0] && <span className="text-sm font-normal text-muted"> from {partyPrice(c.proposals[0])}</span>}
          </h3>
          <ul className="mt-2 divide-y divide-line rounded-2xl bg-white px-4">
            {c.proposals.map((p) => (
              <Fare key={p.proposal_id} fare={p} />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

function Cheapest(props: { days: CashDay[]; pick: CheapestPick | null }) {
  const pick = props.pick;
  const fare = pick
    ? props.days.flatMap((d) => d.cabins.flatMap((c) => c.proposals)).find((p) => p.proposal_id === pick.proposal_id)
    : undefined;
  if (!pick || !fare) return null;
  return (
    <section aria-label="Cheapest" className={`mt-4 ${card}`}>
      <div className={label}>Cheapest</div>
      <div className="mt-1 text-sm">
        <strong>{route(fare)}</strong> · {dayLabel(fare.on)}
      </div>
      <div className="mt-1 text-lg font-bold">
        {partyPrice(fare)} <span className="text-sm font-normal text-muted">{perPerson(fare)}</span>
      </div>
      <div className={hint}>{[times(fare), stopsText(fare), flights(fare)].join(" · ")}</div>
      <Flags fare={fare} cabin={pick.cabin} />
      <SearchLink fare={fare} />
    </section>
  );
}

function Fare({ fare: f }: { fare: CashProposal }) {
  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-bold">{times(f)}</span>
        <span>
          {flights(f)} · {stopsText(f)}
        </span>
      </div>
      <div className="mt-1">
        <strong>{partyPrice(f)}</strong> <span className="text-muted">{perPerson(f)}</span>
      </div>
      <Flags fare={f} cabin={f.cabin_matches ? null : flownCabins(f)} />
      <SearchLink fare={f} />
    </li>
  );
}

/** Price level, lowest seen, the Cash Limit, another cabin and "as of". */
function Flags(props: { fare: CashProposal; cabin: string | null }) {
  const f = props.fare;
  const labels = [
    props.cabin,
    f.over_cash_limit && "over Cash Limit",
    f.as_of && `as of ${shortDate(f.as_of)}`,
  ].filter((x): x is string => Boolean(x));
  return (
    <div className={`${hint} flex flex-wrap items-center gap-1`}>
      {f.price_level && <span className="font-semibold">{LEVELS[f.price_level]}</span>}
      {f.lowest_seen && (
        <span>
          lowest seen {money({ amount: f.lowest_seen.price, currency: f.lowest_seen.currency })} on{" "}
          {shortDate(f.lowest_seen.on)}
        </span>
      )}
      {labels.map((l) => (
        <span
          key={l}
          className={`rounded-full px-2 py-0.5 ${l === "over Cash Limit" ? "bg-accent text-white" : "bg-bg text-muted"}`}
        >
          {l}
        </span>
      ))}
    </div>
  );
}

function SearchLink({ fare }: { fare: CashProposal }) {
  return (
    <SafeLink href={fare.search_url} className={`mt-2 inline-block ${smallButton}`}>
      Search on Google Flights
    </SafeLink>
  );
}

// ---------- formatting ----------

const LEVELS = { low: "Low price", typical: "Typical price", high: "High price" };

const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const partyPrice = (f: CashProposal) => money({ amount: f.price, currency: f.currency });

const perPerson = (f: CashProposal) => `${money({ amount: f.per_person, currency: f.currency })}/person`;

/** "09:00 – 14:00", with "+1" when it lands a day or more later. */
function times(f: CashProposal): string {
  const clock = (t: string | null) => t?.slice(11, 16) || "--:--";
  let text = `${clock(f.departs_at)} – ${clock(f.arrives_at)}`;
  if (f.departs_at && f.arrives_at) {
    const days = Math.round(
      (Date.parse(`${f.arrives_at.slice(0, 10)}T00:00:00Z`) - Date.parse(`${f.departs_at.slice(0, 10)}T00:00:00Z`)) /
        86_400_000,
    );
    if (days > 0) text += ` +${days}`;
  }
  return text;
}

/** "ZZ 7, YY 42". */
const flights = (f: CashProposal) => f.segments.map((s) => `${s.airline} ${s.flight_number}`).join(", ") || "Flight";

function stopsText(f: CashProposal): string {
  if (f.stops === 0) return "nonstop";
  const via = f.segments.slice(0, -1).map((s) => s.destination);
  return `${f.stops} ${f.stops === 1 ? "stop" : "stops"}${via.length ? ` via ${via.join(", ")}` : ""}`;
}

function route(f: CashProposal): string {
  const first = f.segments[0];
  const last = f.segments[f.segments.length - 1];
  return first && last ? `${first.origin} to ${last.destination}` : flights(f);
}

/** The cabins Google priced, when not the one searched: "business". */
function flownCabins(f: CashProposal): string {
  const flown = [...new Set(f.segments.map((s) => s.cabin?.replace(/_/g, " ")).filter(Boolean))];
  return flown.join(" + ") || "another cabin";
}
