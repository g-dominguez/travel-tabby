/** The API's Stop shapes (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy). */

/** A place the group stays, with arrival and departure dates like 2027-06-01, within the Trip's dates (ADR 0008). */
export type Stop = { id: string; name: string; arrivalDate: string; departureDate: string };

/** What the app sends to add or edit a Stop. */
export type StopRequest = Omit<Stop, "id">;
