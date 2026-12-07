/** The API's Trip shapes (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy). */

export type TripSummary = { id: string; name: string; startDate: string; endDate: string };

export type Trip = TripSummary & {
  currency: string;
  howToPay: string;
  roster: { name: string }[];
  viewer: { isConductor: boolean };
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
