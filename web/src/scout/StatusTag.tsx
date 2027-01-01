import type { ReactNode } from "react";

/** A Brief's status as a small pill: "drafting", "version 2 to approve", "running". White on the page, tinted on a card. */
export function StatusTag({ onPage = false, children }: { onPage?: boolean; children: ReactNode }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold text-muted ${onPage ? "bg-white" : "bg-bg"}`}>
      {children}
    </span>
  );
}
