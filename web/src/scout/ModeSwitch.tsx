export type Mode = "Trips" | "Scout";

/** The header's Trips | Scout switch, for a Conductor who can use Travel Scout (#131). */
export function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div role="group" aria-label="Trips or Scout" className="flex shrink-0 rounded-full bg-white/10 p-0.5">
      {(["Trips", "Scout"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
          className={`rounded-full px-3 py-1 font-semibold ${mode === m ? "bg-white text-brand" : "text-white"}`}
        >
          {m}
        </button>
      ))}
    </div>
  );
}
