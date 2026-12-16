// What Home shows depends on today (ADR 0008, issue 88). "Today" is the date on the phone, with no
// time zone conversion, so these rules take dates like 2027-06-03 and never a moment in time.
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Stop } from "./stops";
import { countdown, currentStop, localToday, tripPhase } from "./today";

// Far from UTC, so a date worked out in UTC would land on a different day than the phone shows.
const originalTimeZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Pacific/Auckland";
});
afterAll(() => {
  process.env.TZ = originalTimeZone;
});

test("today is the date on the phone's own calendar, just after midnight included", () => {
  // Auckland is UTC+12 in June: 1:00am on June 4 there is still June 3 in UTC.
  expect(localToday(new Date(2027, 5, 3, 23, 30))).toBe("2027-06-03");
  expect(localToday(new Date(2027, 5, 4, 1, 0))).toBe("2027-06-04");
});

test("the Trip is before, during or after by today's date, with both end days during", () => {
  const trip = { startDate: "2027-06-01", endDate: "2027-06-15" };

  expect(tripPhase(trip, "2027-05-31")).toBe("before");
  expect(tripPhase(trip, "2027-06-01")).toBe("during");
  expect(tripPhase(trip, "2027-06-08")).toBe("during");
  expect(tripPhase(trip, "2027-06-15")).toBe("during");
  expect(tripPhase(trip, "2027-06-16")).toBe("after");
});

function stop(name: string, arrivalDate: string, departureDate: string): Stop {
  return { id: name.toLowerCase(), name, arrivalDate, departureDate, groupDetails: {} };
}

const LISBON = stop("Lisbon", "2027-06-01", "2027-06-05");
const PORTO = stop("Porto", "2027-06-05", "2027-06-10");
const MADRID = stop("Madrid", "2027-06-12", "2027-06-15");

test("the current Stop is the one today falls in, whatever order the Stops come in", () => {
  expect(currentStop([MADRID, PORTO, LISBON], "2027-06-01")?.name).toBe("Lisbon");
  expect(currentStop([MADRID, PORTO, LISBON], "2027-06-08")?.name).toBe("Porto");
});

test("on a shared travel day, the current Stop is the one being arrived at", () => {
  expect(currentStop([PORTO, LISBON], "2027-06-05")?.name).toBe("Porto");
});

test("on a day with no Stop there's no current Stop", () => {
  expect(currentStop([LISBON, PORTO, MADRID], "2027-06-11")).toBeUndefined();
  expect(currentStop([], "2027-06-03")).toBeUndefined();
});

test("the countdown to the Trip is in whole days", () => {
  expect(countdown("2027-06-01", "2027-05-20")).toBe("12 days to go");
  expect(countdown("2027-06-01", "2027-05-30")).toBe("2 days to go");
  expect(countdown("2027-06-01", "2027-05-31")).toBe("Tomorrow");
  // Clocks in Auckland go forward on 2027-09-26, so these two days are only 47 hours apart there.
  expect(countdown("2027-09-27", "2027-09-25")).toBe("2 days to go");
});
