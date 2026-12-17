import type { ReactNode } from "react";
import partyCats from "./assets/party-cats.webp";

/**
 * The app icon's tabby head (web/public/icons/icon.svg), drawn in the page so it can take
 * theme colours. fur and stripes are Tailwind fill classes, such as "fill-brand". Decorative.
 */
export function Cat({ fur, stripes, className }: { fur: string; stripes: string; className?: string }) {
  return (
    <svg viewBox="130 120 252 270" className={className} aria-hidden="true">
      <g className={fur}>
        <path d="M150 250 L160 130 L225 185 Z" />
        <path d="M362 250 L352 130 L287 185 Z" />
        <ellipse cx="256" cy="275" rx="125" ry="105" />
      </g>
      <g className={stripes}>
        <rect x="248" y="178" width="16" height="44" rx="8" />
        <rect x="216" y="186" width="14" height="32" rx="7" />
        <rect x="282" y="186" width="14" height="32" rx="7" />
        <ellipse cx="211" cy="265" rx="14" ry="19" />
        <ellipse cx="301" cy="265" rx="14" ry="19" />
        <path d="M241 300 L271 300 L256 316 Z" />
      </g>
    </svg>
  );
}

/** The greyed-out cat over a short message, for a list with nothing in it. */
export function EmptyCat({ children }: { children: ReactNode }) {
  return (
    <div className="mt-10 flex flex-col items-center text-center text-sm text-muted">
      <Cat fur="fill-line" stripes="fill-bg" className="h-16 w-16" />
      <p className="mt-2">{children}</p>
    </div>
  );
}

/** The header logo: the cat on a pink tile. */
export function Logo() {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent">
      <Cat fur="fill-brand" stripes="fill-accent" className="h-7 w-7" />
    </div>
  );
}

/**
 * Six tabbies dancing at a beach party: the banner at the top of a Traveler's Home. Decorative, so no
 * alt text. Cropped to the cats; nothing is ever written on it.
 */
export function PartyCats() {
  return <img src={partyCats} alt="" className="mb-4 h-36 w-full rounded-3xl object-cover object-[50%_80%] shadow-lg" />;
}
