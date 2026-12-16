/** The API's Plan shape, and where each Plan shows on the itinerary (ADR 0008). */
import type { LinkedPrice } from "./expenses";
import type { Stop } from "./stops";

/**
 * Something on the itinerary for a date like 2027-06-03. Time is a plain local time like 19:00,
 * with no time zone. Time, place and note are left out when not filled in. A Plan stores its date,
 * never its Stop: which Stop it falls under is worked out here, from the date.
 */
export type Plan = {
  id: string;
  title: string;
  date: string;
  time?: string;
  place?: string;
  note?: string;
  travel: boolean;
  /** Its linked Expense (a boat tour), only for the Conductor and Travelers with a Share in it. */
  expense?: LinkedPrice;
};

/** What the app sends to add or edit a Plan: every field, with "" for any left blank. */
export type PlanRequest = { title: string; date: string; time: string; place: string; note: string; travel: boolean };

/** One day's Plans. */
export type Day = { date: string; plans: Plan[] };

/**
 * One entry on the Itinerary tab, in order: a Stop with its Plans, or the Travel Plans drawn
 * between two Stops on the travel day they share.
 */
export type Entry =
  | { kind: "stop"; stop: Stop; days: Day[] }
  | { kind: "travel"; plans: Plan[] }
  /** Plans on days with no Stop, under a plain heading like "Before the first Stop". */
  | { kind: "noStop"; heading: string; days: Day[] };

/**
 * The Itinerary tab: each Stop in date order with its Plans, by day, and Travel between them.
 * Plans on days with no Stop aren't hidden: they show in date order under a plain heading,
 * before, between or after the Stops.
 */
export function itinerary(stops: Stop[], plans: Plan[]): Entry[] {
  const ordered = inDateOrder(stops);
  const sharedDays = new Set(ordered.slice(1).filter((s, i) => s.arrivalDate === ordered[i].departureDate).map((s) => s.arrivalDate));
  const isBetween = (p: Plan) => p.travel && sharedDays.has(p.date);
  const noStop = plans.filter((p) => !isBetween(p) && stopFor(p, ordered) === undefined);
  const entries: Entry[] = [];
  const addNoStop = (heading: string, fits: (p: Plan) => boolean) => {
    const days = byDay(noStop.filter(fits));
    if (days.length > 0) entries.push({ kind: "noStop", heading, days });
  };
  if (ordered.length === 0) addNoStop("Plans", () => true);
  ordered.forEach((stop, i) => {
    const previous = ordered[i - 1];
    if (previous) addNoStop(`Between ${previous.name} and ${stop.name}`, (p) => previous.departureDate < p.date && p.date < stop.arrivalDate);
    else addNoStop("Before the first Stop", (p) => p.date < stop.arrivalDate);
    entries.push({ kind: "stop", stop, days: byDay(plans.filter((p) => !isBetween(p) && stopFor(p, ordered) === stop)) });
    const travel = plans.filter((p) => isBetween(p) && p.date === stop.departureDate);
    if (travel.length > 0) entries.push({ kind: "travel", plans: travel });
  });
  const last = ordered.at(-1);
  if (last) addNoStop("After the last Stop", (p) => p.date > last.departureDate);
  return entries;
}

/**
 * A Stop page's Plans, by day. On a shared travel day, Travel shows on the page of the Stop being
 * left (at the bottom, as its last day) and every other Plan on the page of the Stop being arrived at.
 */
export function stopPlans(stop: Stop, stops: Stop[], plans: Plan[]): Day[] {
  const ordered = inDateOrder(stops);
  return byDay(plans.filter((p) => stopFor(p, ordered)?.id === stop.id));
}

/**
 * The Stop a Plan's date falls in, or undefined on a day with no Stop. On a shared travel day
 * (one Stop's departure date is the next one's arrival date) it's the Stop being left for Travel,
 * and the Stop being arrived at for any other Plan. `stops` must be in date order.
 */
function stopFor(plan: Plan, stops: Stop[]): Stop | undefined {
  const fallsIn = (s: Stop) => s.arrivalDate <= plan.date && plan.date <= s.departureDate;
  const matching = stops.filter(fallsIn);
  return plan.travel ? matching[0] : matching.at(-1);
}

function inDateOrder(stops: Stop[]): Stop[] {
  return [...stops].sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
}

/**
 * Plans grouped by date, days in date order, and within a day the untimed Plans first, then by time.
 * Dates are YYYY-MM-DD and times HH:MM text, so comparing the text compares them ("" comes first).
 */
function byDay(plans: Plan[]): Day[] {
  const days = new Map<string, Plan[]>();
  const order = (a: Plan, b: Plan) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "");
  for (const plan of [...plans].sort(order)) {
    days.set(plan.date, [...(days.get(plan.date) ?? []), plan]);
  }
  return [...days].map(([date, plans]) => ({ date, plans }));
}
