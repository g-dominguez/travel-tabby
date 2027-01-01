/**
 * A link into Scout from one of its emails (#138, travel-scout#84):
 * - ?scout={briefId}: that Brief's page
 * - ?scout={briefId}&day=YYYY-MM-DD&hub={city}: its Proposals, on that day with that hub open
 * - ?scout={briefId}#stretch-{n}: its Chat, at that stretch question
 */
export type ScoutLink = { briefId: string; day?: string; hub?: string; stretch?: number };

export function readScoutLink(location: Pick<Location, "search" | "hash">): ScoutLink | null {
  const query = new URLSearchParams(location.search);
  const briefId = query.get("scout");
  if (!briefId) return null;
  const stretch = /^#stretch-(\d+)$/.exec(location.hash)?.[1];
  return {
    briefId,
    day: query.get("day") || undefined,
    hub: query.get("hub") || undefined,
    stretch: stretch ? Number(stretch) : undefined,
  };
}
