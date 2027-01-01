import type { Auth } from "../auth";

/**
 * Whether this sign-in can use Travel Scout (#131, ADR 0011). Scout keeps its own allow-list, so we ask
 * Scout: one GET /briefs with the signed-in ID token. Only a 200 counts; a 403 (not on the list), a 401,
 * or Scout being unreachable all mean no, and the switch stays hidden.
 */
export async function canUseScout(auth: Auth, scoutApiUrl: string): Promise<boolean> {
  try {
    const token = await auth.idToken();
    if (!token) return false;
    const response = await fetch(`${scoutApiUrl}/briefs`, { headers: { authorization: `Bearer ${token}` } });
    return response.ok;
  } catch {
    return false;
  }
}
