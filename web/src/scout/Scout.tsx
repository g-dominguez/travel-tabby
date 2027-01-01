import { useMemo, useState } from "react";
import type { Auth } from "../auth";
import { scoutApi } from "./api";
import { BriefList } from "./BriefList";
import { BriefPage } from "./BriefPage";

/**
 * Travel Scout inside the app (#131, ADR 0011), behind the header's Trips | Scout switch. It opens on
 * the Briefs list; a Brief opens with "← All Briefs" and its own Chat | Proposals tabs at the bottom.
 * Everything comes from Scout's API, and everything Scout sends is shown as plain text.
 */
export function Scout({ auth, apiUrl }: { auth: Auth; apiUrl: string }) {
  const api = useMemo(() => scoutApi(auth, apiUrl), [auth, apiUrl]);
  const [open, setOpen] = useState<string | null>(null);
  return open ? (
    <BriefPage key={open} api={api} threadId={open} back={() => setOpen(null)} />
  ) : (
    <BriefList api={api} open={setOpen} />
  );
}
