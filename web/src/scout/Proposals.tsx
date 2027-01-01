/*
 * An award Brief's Proposals (ported from Scout's web/src/Proposals.tsx): the picks (Fewest points and
 * Least cash, with the trade between them), a row of day chips (the day the award flight leaves), then one
 * row per hub city for that day, in Scout's order. A hub opens in place to show how to get there and its
 * lines. Opening a line rechecks its seats when the Brief's call budget allows (Scout decides and says why not).
 *
 * Scout's emails link here with a day and hub (?scout=&day=&hub=, #138): that day is chosen and that hub open.
 */
import { useState } from "react";
import { card, hint, label, Problem, secondaryButton, smallButton } from "../ui";
import type {
  Cabin,
  DayView,
  GroupSeats,
  HubView,
  LineView,
  OpenedProposal,
  PickView,
  PicksView,
  PositioningStep,
  ScoutApi,
} from "./api";
import { dayLabel, money } from "./format";
import { SafeLink } from "./SafeLink";

const TOP_LINES = 3;

type Opening = { api: ScoutApi; threadId: string; onCallsUsed: (used: number) => void };

export function Proposals(
  props: Opening & {
    days: DayView[];
    picks: PicksView;
    lastBuildShort: boolean;
    /** From a link in Scout's emails (#138): the day to choose and the hub to open, if that day has them. */
    startDay?: string;
    startHub?: string;
  },
) {
  const { days } = props;
  const startDay = days.find((d) => d.day === props.startDay) ?? days[0];
  const [day, setDay] = useState(startDay?.day);
  const [openHub, setOpenHub] = useState(startDay?.hubs.find((h) => h.city === props.startHub)?.city);

  // The last build skipped or failed a lookup, so the list may change.
  const shortNote = props.lastBuildShort && (
    <Problem className="mt-0">The last build couldn't check every price, so this list may change on the next one.</Problem>
  );

  if (days.length === 0) {
    return (
      <section aria-label="Proposals">
        {shortNote}
        <p className={hint}>No Proposals yet. They show here once a search finds seats.</p>
      </section>
    );
  }

  const selected = days.find((d) => d.day === day) ?? days[0];
  const opening = { api: props.api, threadId: props.threadId, onCallsUsed: props.onCallsUsed };
  return (
    <section aria-label="Proposals">
      {shortNote}
      <Picks {...opening} picks={props.picks} />
      <DayChips
        days={days.map((d) => {
          const lines = d.hubs.reduce((n, h) => n + h.lines.length, 0);
          const fresh = d.hubs.reduce((n, h) => n + h.new_lines, 0);
          return { day: d.day, count: `${lines} ${lines === 1 ? "option" : "options"}${fresh > 0 ? ` · ${fresh} new` : ""}` };
        })}
        selected={selected.day}
        choose={(next) => {
          setDay(next);
          setOpenHub(undefined);
        }}
      />
      <div className="mt-3 space-y-2">
        {selected.hubs.map((h) => (
          <HubRow
            key={`${selected.day}-${h.city}`}
            {...opening}
            hub={h}
            expanded={openHub === h.city}
            toggle={() => setOpenHub(openHub === h.city ? undefined : h.city)}
          />
        ))}
      </div>
    </section>
  );
}

/** The day chips, shared with a Cash Brief's Proposals: one per departure day, with how many options. */
export function DayChips(props: { days: { day: string; count: string }[]; selected: string; choose: (day: string) => void }) {
  return (
    <div role="tablist" aria-label="Day the flight leaves" className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1">
      {props.days.map((d) => {
        const on = d.day === props.selected;
        return (
          <button
            key={d.day}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => props.choose(d.day)}
            className={`flex shrink-0 flex-col rounded-2xl px-3 py-2 text-left text-sm ${on ? "bg-brand text-white" : "bg-white"}`}
          >
            <span className="font-semibold">{dayLabel(d.day)}</span>
            <span className={`text-xs ${on ? "text-white/70" : "text-muted"}`}>{d.count}</span>
          </button>
        );
      })}
    </div>
  );
}

function Picks(props: Opening & { picks: PicksView }) {
  const [first, second] = props.picks.picks;
  if (!first) return null;
  const pickCard = (pick: PickView) => <PickCard key={pick.proposal_id} {...props} pick={pick} />;
  return (
    <div aria-label="Picks" className="mt-4 space-y-2">
      {pickCard(first)}
      {props.picks.trade && <p className={`${hint} text-center`}>↕ {props.picks.trade}</p>}
      {second && pickCard(second)}
    </div>
  );
}

function PickCard(props: Opening & { pick: PickView }) {
  const p = props.pick;
  return (
    <div className={card}>
      <div className={label}>{p.title}</div>
      <div className="mt-1 text-sm">
        <strong>{p.route}</strong> · {p.dates}
      </div>
      <div className="mt-1 text-lg font-bold">{p.price}</div>
      <div className={hint}>{p.flight}</div>
      <Labels labels={p.notes} />
      <Cards cards={p.cards} />
      <Opener {...props} proposalId={p.proposal_id} />
    </div>
  );
}

function Labels({ labels }: { labels: string[] }) {
  if (labels.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {labels.map((l) => (
        <span key={l} className="rounded-full bg-bg px-2 py-0.5 text-xs text-muted">
          {l}
        </span>
      ))}
    </div>
  );
}

/** What each Booking Group pays from each card, e.g. "Chase 56,300 · Amex 70,375". */
function Cards({ cards }: { cards: string[] }) {
  if (cards.length === 0) return null;
  return (
    <ul className={`${hint} mt-2`}>
      {cards.map((c) => (
        <li key={c}>{c}</li>
      ))}
    </ul>
  );
}

function HubRow(props: Opening & { hub: HubView; expanded: boolean; toggle: () => void }) {
  const h = props.hub;
  const [all, setAll] = useState(false);
  const shown = all ? h.lines : h.lines.slice(0, TOP_LINES);
  // The cost per person shows here only, not again in "From <city>" below.
  const sub = [
    h.home && `In ${h.city}`,
    h.getting_there.length > 0 && (h.cost_per_person ? `${money(h.cost_per_person)}/person` : "cost unknown"),
    `${h.lines.length} ${h.lines.length === 1 ? "option" : "options"}`,
  ].filter(Boolean);
  return (
    <div className="rounded-2xl bg-white">
      <button type="button" aria-expanded={props.expanded} onClick={props.toggle} className="w-full p-4 text-left">
        <span className="flex items-center justify-between gap-2">
          <span className="font-bold">
            {h.city}
            {h.new_lines > 0 && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs text-white">{h.new_lines} new</span>}
          </span>
          <span aria-hidden="true" className="text-muted">
            {props.expanded ? "▾" : "▸"}
          </span>
        </span>
        <span className="mt-1 flex flex-wrap gap-3 text-sm">
          {h.best.map((b) => (
            <span key={b.cabin}>
              {CABIN_SHORT[b.cabin]} <strong>{points(b.points_per_seat)}</strong>
            </span>
          ))}
        </span>
        <span className={`block ${hint}`}>{sub.join(" · ")}</span>
      </button>
      {props.expanded && (
        <div className="border-t border-line px-4 pb-4">
          {h.getting_there.length > 0 && (
            <p className={`${hint} mt-3`}>
              From {h.from_city}: {h.getting_there.map(stepText).join(", then ")}
            </p>
          )}
          <ul className="divide-y divide-line">
            {shown.map((line) => (
              <Line key={line.proposal_id} {...props} line={line} />
            ))}
          </ul>
          {h.lines.length > TOP_LINES && (
            <button type="button" onClick={() => setAll(!all)} className={`mt-2 ${smallButton}`}>
              {all ? "Show top 3" : `+${h.lines.length - TOP_LINES} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Line(props: Opening & { line: LineView }) {
  const l = props.line;
  const mixed = l.groups.length > 1;
  const programs = [...new Set(l.groups.map((g) => g.program))].join(", ");
  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-bold">{l.departs_at ?? "--:--"}</span>
        <span>
          {l.flight_numbers ?? "Flight"} to <strong>{l.lands_in}</strong> · {stopsText(l)}
        </span>
        <ChangeTag change={l.change} />
      </div>
      <ul className="mt-1">
        {l.groups.map((g) => (
          <li key={g.booking_group}>
            {mixed && <span className="text-muted">{g.booking_group}: </span>}
            <GroupPrice group={g} />
          </li>
        ))}
      </ul>
      <div className={hint}>
        {[programs, l.arrives_at && `lands ${l.lands_in} ${landing(l.arrives_at)}`, l.timing].filter(Boolean).join(" · ")}
      </div>
      <Labels labels={[...l.labels, ...l.old_prices]} />
      {l.onward.map((step, i) => (
        <p key={i} className={hint}>
          then {onwardText(step)}
        </p>
      ))}
      <Cards cards={l.cards} />
      <Opener {...props} proposalId={l.proposal_id} />
    </li>
  );
}

/** Open: recheck the Proposal's seats (when the budget allows) and show it. */
function Opener(props: Opening & { proposalId: string }) {
  const [opened, setOpened] = useState<OpenedProposal>();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const open = async () => {
    if (opened) {
      // Already rechecked once on this page: show it again without another call.
      setShown(true);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const result = await props.api.openProposal(props.threadId, props.proposalId);
      setOpened(result);
      setShown(true);
      props.onCallsUsed(result.calls_used_today);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!shown && (
        <button type="button" onClick={open} disabled={busy} className={`mt-2 ${smallButton}`}>
          {busy ? "Rechecking seats…" : "Open"}
        </button>
      )}
      {error && <Problem>{error}</Problem>}
      {opened && shown && (
        <>
          <ProposalDetails opened={opened} />
          <button type="button" onClick={() => setShown(false)} className={`mt-2 ${smallButton}`}>
            Close
          </button>
        </>
      )}
    </>
  );
}

function GroupPrice({ group: g }: { group: GroupSeats }) {
  return (
    <span>
      {g.seats}× {CABIN_SHORT[g.cabin]} <strong>{points(g.points_per_seat)}</strong>
      <span className="text-muted"> /seat</span>
      {g.was_points_per_seat !== null && (
        <>
          {" "}
          <s className="text-muted">{points(g.was_points_per_seat)}</s>
        </>
      )}
      {g.taxes_per_seat && <span className="text-muted"> + {money(g.taxes_per_seat)} taxes</span>}
    </span>
  );
}

// What the alert email said -> the tag shown.
const CHANGES: Record<string, string> = {
  New: "New",
  "price dropped": "Dropped",
  "back in availability": "Back",
  "seats running low": "Few seats",
};

function ChangeTag({ change }: { change: string | null }) {
  if (!change) return null;
  return <span className="rounded-full bg-accent px-2 py-0.5 text-xs text-white">{CHANGES[change] ?? change}</span>;
}

function ProposalDetails({ opened }: { opened: OpenedProposal }) {
  const p = opened.proposal;
  const [copied, setCopied] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p.copy_for_the_group);
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy: select the text above instead");
    }
  };
  const heading = `mt-3 ${label}`;
  return (
    <div className="mt-3 rounded-xl bg-bg p-3 text-sm">
      <p className={opened.rechecked ? "font-semibold" : "font-semibold text-accent-text"}>{opened.note}</p>
      <p className="mt-1">{p.price}</p>
      {p.cash_limit_status && <p>Cash Limit: {p.cash_limit_status}</p>}
      {p.groups.length > 0 && (
        <>
          <h3 className={heading}>Booking Groups</h3>
          <ul>
            {p.groups.map((g) => (
              <li key={g.booking_group} className="mt-1">
                <strong>{g.booking_group}</strong>: {g.line}
                <ul className="text-muted">
                  {g.details.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 className={heading}>Seats</h3>
      <ul>
        {p.seats.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      {p.cash_lines.length > 0 && (
        <>
          <h3 className={heading}>Cash</h3>
          <ul>
            {p.cash_lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
      {p.booking_links.length > 0 && (
        <>
          <h3 className={heading}>Book</h3>
          <ul>
            {p.booking_links.map(([program, link]) => (
              <li key={program}>
                <SafeLink href={link} className="font-semibold text-accent-text underline">
                  {program}
                </SafeLink>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 font-semibold text-accent-text">{p.warning}</p>
      <h3 className={heading}>Copy for the group</h3>
      <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-white p-2 font-sans">{p.copy_for_the_group}</pre>
      <button type="button" onClick={copy} className={`mt-2 ${secondaryButton}`}>
        {copied ?? "Copy"}
      </button>
    </div>
  );
}

// ---------- formatting ----------

const CABIN_SHORT: Record<Cabin, string> = {
  first: "First",
  business: "Biz",
  "premium economy": "PE",
  economy: "Eco",
};

/** 53,000 -> "53k"; 52,500 -> "52.5k". */
function points(n: number): string {
  const k = n / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
}

/** A local ISO time, read as written: "2027-07-18T15:20:00" -> "Jul 18, 15:20". */
function landing(local: string): string {
  const day = new Date(`${local.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${day}, ${local.slice(11, 16)}`;
}

function stopsText(l: LineView): string {
  if (l.stops === 0) return "nonstop";
  const via = l.connections.length ? ` via ${l.connections.join(", ")}` : "";
  return `${l.stops} ${l.stops === 1 ? "stop" : "stops"}${via}`;
}

/** E.g. "flight JFK to LAX on Mon, Jul 19 · award · $45/person · lands 21:10". */
function onwardText(s: PositioningStep): string {
  return [
    stepText(s),
    ...s.labels,
    s.kind === "stay" ? null : s.cost_per_person ? `${money(s.cost_per_person)}/person` : "price unknown",
    s.arrives_at?.slice(11, 16) && `lands ${s.arrives_at.slice(11, 16)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function stepText(s: PositioningStep): string {
  const on = dayLabel(s.on);
  if (s.kind === "stay") return `${s.nights} ${s.nights === 1 ? "night" : "nights"} in ${s.origin} from ${on}`;
  return `${s.kind} ${s.origin} to ${s.destination} on ${on}`;
}
