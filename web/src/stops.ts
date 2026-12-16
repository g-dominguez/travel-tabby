import type { LinkedPrice } from "./expenses";

/** The API's Stop shapes (see api/src/travel_tabby_api/handler.py; ADR 0003 explains the copy). */

/**
 * What everyone on the Trip needs to know about a Stop (ADR 0008). Every field is optional,
 * and the API sends only the ones filled in. Times are plain local times like 15:00.
 */
export type GroupDetails = {
  lodgingName?: string;
  address?: string;
  checkIn?: string;
  checkOut?: string;
  wifiName?: string;
  wifiPassword?: string;
  notes?: string;
};

/** A place the group stays, with arrival and departure dates like 2027-06-01, within the Trip's dates (ADR 0008). */
export type Stop = {
  id: string;
  name: string;
  arrivalDate: string;
  departureDate: string;
  groupDetails: GroupDetails;
  /** Its linked Expense (its lodging), only for the Conductor and Travelers with a Share in it. */
  expense?: LinkedPrice;
};

/** What the app sends to add or edit a Stop. Its Group Details are saved separately, on its Stop page. */
export type StopRequest = Omit<Stop, "id" | "groupDetails" | "expense">;

/** A link that opens the address in a map: Google Maps' cross-platform search URL, which works in any browser or the app. */
export function mapLink(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}
