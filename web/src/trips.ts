/** The API's Trip shapes (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy). */

export type TripSummary = { id: string; name: string; startDate: string; endDate: string };

export type Trip = TripSummary & {
  currency: string;
  howToPay: string;
  /** Names of the Trip's active Travelers: what everyone on the Trip sees. */
  /** Active Travelers, Conductor first. The ID is what an Expense's split or a Repayment names them by. */
  roster: { id: string; name: string }[];
  /** Who's looking (in a preview, the Traveler previewed), and whether they can write anything of their own:
   * not once deactivated, and never in a preview. Screens offer no write buttons when they can't. */
  viewer: { isConductor: boolean; travelerId: string; canWrite: boolean };
  /** Only for the Conductor: everyone's details, deactivated Travelers included. */
  travelers?: RosterTraveler[];
};

/** email is null until the Conductor adds it: until then, nobody can sign in as them. */
export type RosterTraveler = {
  id: string;
  name: string;
  email: string | null;
  isConductor: boolean;
  active: boolean;
  signIn: SignIn;
};

/** Whether a Traveler can sign in yet, and whether they have opened this Trip. */
export type SignIn = "noEmail" | "notSignedIn" | "signedIn";

/** How a sign-in status reads on screen. */
export const SIGN_IN_LABELS: Record<SignIn, string> = {
  noEmail: "No email yet",
  notSignedIn: "Not signed in yet",
  signedIn: "Signed in",
};

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const YEAR = new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "UTC" });

/** "Jun 1 – Jun 15, 2027", or "Dec 28, 2027 – Jan 3, 2028" across a new year. */
export function dateRange(startDate: string, endDate: string): string {
  // Read as midnight UTC and format in UTC, so the day never shifts with the device's time zone.
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const [startYear, endYear] = [YEAR.format(start), YEAR.format(end)];
  if (startYear === endYear) return `${MONTH_DAY.format(start)} – ${MONTH_DAY.format(end)}, ${endYear}`;
  return `${MONTH_DAY.format(start)}, ${startYear} – ${MONTH_DAY.format(end)}, ${endYear}`;
}

/** "Jan 10, 2027" for a calendar date like 2027-01-10, the same in every time zone. */
export function formatDate(date: string): string {
  return `${MONTH_DAY.format(new Date(`${date}T00:00:00Z`))}, ${YEAR.format(new Date(`${date}T00:00:00Z`))}`;
}

const WEEKDAY_MONTH_DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** "Thu, Jun 3" for a calendar date like 2027-06-03, the same in every time zone: a day's heading on the itinerary. */
export function formatDay(date: string): string {
  return WEEKDAY_MONTH_DAY.format(new Date(`${date}T00:00:00Z`));
}

const LOCAL_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "Jan 11, 2027" for a moment like 2027-01-11T09:00:00+00:00, on the viewer's own calendar. */
export function formatMoment(timestamp: string): string {
  return LOCAL_DATE.format(new Date(timestamp));
}

const CLOCK = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

/** "3:00 PM" for a plain local time like 15:00. No time zone is applied: the time is
 * wherever the group is that day (ADR 0008), so it's read and formatted in UTC to stay put. */
export function formatTime(time: string): string {
  return CLOCK.format(new Date(`1970-01-01T${time}:00Z`));
}
