import type { Auth } from "./auth";

export class SignedOut extends Error {}

/** GET from our API with the signed-in person's ID token. Throws SignedOut on 401. */
export async function apiGet<T>(auth: Auth, path: string): Promise<T> {
  const token = await auth.idToken();
  if (!token) throw new SignedOut();
  const response = await fetch(path, { headers: { authorization: `Bearer ${token}` } });
  if (response.status === 401) throw new SignedOut();
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json() as Promise<T>;
}
