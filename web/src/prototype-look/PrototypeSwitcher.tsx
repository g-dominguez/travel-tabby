// PROTOTYPE (#32): floating bar to flip between variants. ← and → keys work too.
import { useEffect } from "react";

export function PrototypeSwitcher({
  variants,
  current,
  onChange,
}: {
  variants: { key: string; name: string }[];
  current: string;
  onChange: (key: string) => void;
}) {
  const index = Math.max(0, variants.findIndex((v) => v.key === current));
  const step = (by: number) => onChange(variants[(index + by + variants.length) % variants.length].key);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!import.meta.env.DEV) return null;
  const { key, name } = variants[index];
  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black px-2 py-1 font-mono text-xs text-white shadow-2xl ring-2 ring-fuchsia-500">
      <button type="button" onClick={() => step(-1)} className="px-2 py-1" aria-label="Previous variant">
        ←
      </button>
      <span className="min-w-48 text-center">
        PROTOTYPE {key} ({name})
      </span>
      <button type="button" onClick={() => step(1)} className="px-2 py-1" aria-label="Next variant">
        →
      </button>
    </div>
  );
}
