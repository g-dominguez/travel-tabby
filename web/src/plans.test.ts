// Where each Plan shows on the itinerary (ADR 0008, issue 86). A Plan stores only its date;
// these rules work out which Stop it falls under, so moving a Stop's dates moves its Plans.
import { expect, test } from "vitest";
import { itinerary, type Plan, stopPlans } from "./plans";
import type { Stop } from "./stops";

function stop(name: string, arrivalDate: string, departureDate: string): Stop {
  return { id: name.toLowerCase(), name, arrivalDate, departureDate, groupDetails: {} };
}

let ids = 0;
function plan(title: string, date: string, extra: Partial<Plan> = {}): Plan {
  return { id: `plan-${++ids}`, title, date, travel: false, ...extra };
}

/** The itinerary as readable lines: a Stop's name, then each of its days and the Plan titles on it. */
function outline(stops: Stop[], plans: Plan[]): string[] {
  return itinerary(stops, plans).flatMap((entry) => {
    if (entry.kind === "travel") return [`~ ${entry.plans.map((p) => p.title).join(", ")}`];
    const heading = entry.kind === "stop" ? entry.stop.name : `# ${entry.heading}`;
    return [heading, ...entry.days.map((d) => `  ${d.date}: ${d.plans.map((p) => p.title).join(", ")}`)];
  });
}

const LISBON = stop("Lisbon", "2027-06-01", "2027-06-05");
const PORTO = stop("Porto", "2027-06-05", "2027-06-10");

test("a Plan shows under the Stop its date falls in, by day", () => {
  const plans = [plan("Fado night", "2027-06-04"), plan("Boat tour", "2027-06-02"), plan("Port tasting", "2027-06-08")];

  expect(outline([LISBON, PORTO], plans)).toEqual([
    "Lisbon",
    "  2027-06-02: Boat tour",
    "  2027-06-04: Fado night",
    "Porto",
    "  2027-06-08: Port tasting",
  ]);
});

test("on a shared travel day, a Plan that isn't Travel shows under the arriving Stop", () => {
  const plans = [plan("Dinner at Cantinho", "2027-06-05")];

  expect(outline([LISBON, PORTO], plans)).toEqual(["Lisbon", "Porto", "  2027-06-05: Dinner at Cantinho"]);
});

test("a Travel Plan on a shared travel day is drawn between the two Stops", () => {
  const plans = [plan("Train to Porto", "2027-06-05", { travel: true, time: "09:00" }), plan("Dinner at Cantinho", "2027-06-05")];

  expect(outline([LISBON, PORTO], plans)).toEqual(["Lisbon", "~ Train to Porto", "Porto", "  2027-06-05: Dinner at Cantinho"]);
});

test("a Plan on a day with no Stop shows in date order under a plain heading, not hidden", () => {
  const sintra = stop("Sintra", "2027-06-03", "2027-06-05");
  const porto = stop("Porto", "2027-06-08", "2027-06-10");
  const plans = [
    plan("Farewell brunch", "2027-06-12"),
    plan("Meet at the airport", "2027-05-31"),
    plan("Douro drive", "2027-06-06"),
    plan("Bus to Porto", "2027-06-07", { travel: true }),
    plan("Pick up the car", "2027-06-02"),
  ];

  expect(outline([porto, sintra], plans)).toEqual([
    "# Before the first Stop",
    "  2027-05-31: Meet at the airport",
    "  2027-06-02: Pick up the car",
    "Sintra",
    "# Between Sintra and Porto",
    "  2027-06-06: Douro drive",
    "  2027-06-07: Bus to Porto",
    "Porto",
    "# After the last Stop",
    "  2027-06-12: Farewell brunch",
  ]);
});

test("with no Stops yet, every Plan shows in date order under one heading", () => {
  const plans = [plan("Boat tour", "2027-06-03"), plan("Flight to Lisbon", "2027-06-01", { travel: true })];

  expect(outline([], plans)).toEqual(["# Plans", "  2027-06-01: Flight to Lisbon", "  2027-06-03: Boat tour"]);
});

test("within a day, Plans with no time come first, then Plans by time", () => {
  const plans = [
    plan("Dinner", "2027-06-02", { time: "19:30" }),
    plan("Boat tour", "2027-06-02", { time: "09:15" }),
    plan("Pastéis anytime", "2027-06-02"),
    plan("Lunch", "2027-06-02", { time: "13:00" }),
  ];

  expect(outline([LISBON], plans)).toEqual(["Lisbon", "  2027-06-02: Pastéis anytime, Boat tour, Lunch, Dinner"]);
});

test("moving a Stop's dates moves which Plans fall under it, with nothing else to update", () => {
  const plans = [plan("Fado night", "2027-06-04")];
  const longerLisbon = stop("Lisbon", "2027-06-01", "2027-06-04");
  const earlierPorto = stop("Porto", "2027-06-04", "2027-06-10");

  expect(outline([LISBON, PORTO], plans)).toEqual(["Lisbon", "  2027-06-04: Fado night", "Porto"]);
  expect(outline([longerLisbon, earlierPorto], plans)).toEqual(["Lisbon", "Porto", "  2027-06-04: Fado night"]);
});

/** A Stop page's Plans as readable lines: each day and the Plan titles on it. */
function stopPage(page: Stop, stops: Stop[], plans: Plan[]): string[] {
  return stopPlans(page, stops, plans).map((d) => `${d.date}: ${d.plans.map((p) => p.title).join(", ")}`);
}

test("a Stop page lists its Plans by day, and a Travel Plan on a shared travel day shows at the bottom of the Stop being left", () => {
  const plans = [
    plan("Train to Porto", "2027-06-05", { travel: true, time: "09:00" }),
    plan("Dinner at Cantinho", "2027-06-05", { time: "20:00" }),
    plan("Boat tour", "2027-06-02"),
    plan("Port tasting", "2027-06-08"),
  ];

  expect(stopPage(LISBON, [LISBON, PORTO], plans)).toEqual(["2027-06-02: Boat tour", "2027-06-05: Train to Porto"]);
  expect(stopPage(PORTO, [LISBON, PORTO], plans)).toEqual(["2027-06-05: Dinner at Cantinho", "2027-06-08: Port tasting"]);
});
