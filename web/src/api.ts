import type { Auth } from "./auth";
import { request } from "./tripApi";

// The errors live with the Trip client now (#164). Screens not yet moved onto it still import them from here, until #165.
export { NotFound, Refused, SignedOut } from "./tripApi";

/**
 * The same sign-in, previewing the app as one Traveler: every request through it asks
 * the API to answer as that Traveler would see it. The API refuses every write in a
 * preview, and refuses previews from anyone but the Trip's Conductor.
 */
export function previewing(auth: Auth, travelerId: string): Auth {
  return { ...auth, previewAs: travelerId };
}

/** GET from our API with the signed-in person's ID token. Throws SignedOut on 401. */
export function apiGet<T>(auth: Auth, path: string): Promise<T> {
  return request<T>(auth, "GET", path);
}

/** POST, PUT or PATCH JSON to our API. Throws Refused with the API's reason on 400 or 403. */
export function apiSend<T>(auth: Auth, method: "POST" | "PUT" | "PATCH", path: string, body: object): Promise<T> {
  return request<T>(auth, method, path, body);
}

/** DELETE something through our API. Throws Refused with the API's reason on 400 or 403. */
export function apiDelete(auth: Auth, path: string): Promise<unknown> {
  return request(auth, "DELETE", path);
}
