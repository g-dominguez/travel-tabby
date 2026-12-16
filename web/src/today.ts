import type { Stop } from "./stops";

/** Where the Trip stands today, for Home and the Dashboard (ADR 0008, issue 88). */

/** Today's date like 2027-06-03, from the phone's own calendar: no time zone conversion. */
export function localToday(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type TripPhase = "before" | "during" | "after";

/** Whether today is before, during or after the Trip. Its first and last days both count as during. */
export function tripPhase(trip: { startDate: string; endDate: string }, today: string): TripPhase {
  // Dates are YYYY-MM-DD text, so comparing the text compares the dates.
  if (today < trip.startDate) return "before";
  if (today > trip.endDate) return "after";
  return "during";
}

/** The Stop today falls in, or undefined on a day with no Stop. On a shared travel day, the Stop being arrived at. */
export function currentStop(stops: Stop[], today: string): Stop | undefined {
  // The same rule as a Plan that isn't Travel (plans.ts): the last Stop, in date order, that today falls in.
  const fallsIn = (s: Stop) => s.arrivalDate <= today && today <= s.departureDate;
  return [...stops].sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate)).filter(fallsIn).at(-1);
}

/** How long until the Trip starts, in whole days: "12 days to go", or "Tomorrow". Only for before the Trip. */
export function countdown(startDate: string, today: string): string {
  // Both dates read as midnight UTC, where every day is 24 hours long, so a clock change never shortens one.
  const days = Math.round((Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days === 1 ? "Tomorrow" : `${days} days to go`;
}
