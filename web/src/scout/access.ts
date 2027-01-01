import type { Auth } from "../auth";
import type { ThreadSummary } from "./api";

/**
 * Whether this sign-in can use Travel Scout (#131, ADR 0011), and if so the IDs of its Briefs. Scout keeps
 * its own allow-list, so we ask Scout: one GET /briefs with the signed-in ID token. Only a 200 counts; a
 * 403 (not on the list), a 401, or Scout being unreachable all answer null, and the switch stays hidden.
 * The IDs let a link from Scout's emails open only a Brief that's the Planner's own (#138).
 */
export async function scoutBriefIds(auth: Auth, scoutApiUrl: string): Promise<string[] | null> {
  try {
    const token = await auth.idToken();
    if (!token) return null;
    const response = await fetch(`${scoutApiUrl}/briefs`, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) return null;
    const { threads } = (await response.json()) as { threads: ThreadSummary[] };
    return threads.map((t) => t.thread_id);
  } catch {
    return null;
  }
}
