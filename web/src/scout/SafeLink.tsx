import type { ReactNode } from "react";

/**
 * A link Scout sent (a booking page, a Google Flights search). Some of what Scout sends comes from web
 * pages, so only an https address becomes a link, opened in a new tab; anything else (javascript:, data:,
 * http:) is shown as plain text and can't be tapped.
 */
export function SafeLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  if (!isHttps(href)) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={className}>
      {children}
    </a>
  );
}

function isHttps(href: string): boolean {
  try {
    return new URL(href).protocol === "https:";
  } catch {
    return false;
  }
}
