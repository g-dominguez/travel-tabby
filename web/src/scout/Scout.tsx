import { useState } from "react";
import type { ScoutApi } from "./api";
import { BriefList } from "./BriefList";
import { BriefPage } from "./BriefPage";
import type { ScoutLink } from "./link";

/**
 * Travel Scout inside the app (#131, ADR 0011), behind the header's Trips | Scout switch. It opens on
 * the Briefs list; a Brief opens with "← All Briefs" and its own Chat | Proposals tabs at the bottom.
 * Everything comes from Scout's API (or, in the demo, the sample), and everything Scout sends is shown as
 * plain text.
 */
export function Scout({ api, sample = false, link }: { api: ScoutApi; sample?: boolean; link?: ScoutLink }) {
  // A link from one of Scout's emails opens straight on its Brief (#138).
  const [open, setOpen] = useState<string | null>(link?.briefId ?? null);
  // Only the first opening follows the link's day, hub or stretch question; "← All Briefs" forgets it.
  const [start, setStart] = useState(link);
  const back = () => {
    setOpen(null);
    setStart(undefined);
  };
  return open ? (
    <BriefPage key={open} api={api} threadId={open} back={back} start={start} />
  ) : (
    <BriefList api={api} open={setOpen} sample={sample} />
  );
}
