import type { Auth } from "./auth";

export class SignedOut extends Error {}

/**
 * The same sign-in, previewing the app as one Traveler: every request through it asks
 * the API to answer as that Traveler would see it. The API refuses every write in a
 * preview, and refuses previews from anyone but the Trip's Conductor.
 */
export function previewing(auth: Auth, travelerId: string): Auth {
  return { ...auth, previewAs: travelerId };
}

/** The API turned a request down (400 or 403). The message is its reason, in plain words. */
export class Refused extends Error {}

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

async function request<T>(auth: Auth, method: string, path: string, body?: object): Promise<T> {
  const token = await auth.idToken();
  if (!token) throw new SignedOut();
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (auth.previewAs) headers["x-preview-as"] = auth.previewAs;
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  if (response.status === 401) throw new SignedOut();
  if (response.status === 400 || response.status === 403) {
    const { error } = await response.json().catch(() => ({ error: "That didn't work." }));
    throw new Refused(error);
  }
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
  return response.json() as Promise<T>;
}
