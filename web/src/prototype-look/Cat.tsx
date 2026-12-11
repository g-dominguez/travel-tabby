// PROTOTYPE (#32): the app icon's tabby head, recolourable so each variant can try its own palette.
export function Cat({ fur, stripes, className }: { fur: string; stripes: string; className?: string }) {
  return (
    <svg viewBox="130 120 252 270" className={className} aria-hidden="true">
      <g style={{ fill: fur }}>
        <path d="M150 250 L160 130 L225 185 Z" />
        <path d="M362 250 L352 130 L287 185 Z" />
        <ellipse cx="256" cy="275" rx="125" ry="105" />
      </g>
      <g style={{ fill: stripes }}>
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
