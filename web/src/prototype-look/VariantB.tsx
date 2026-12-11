// PROTOTYPE (#32) Variant B, "Travel journal": a playful travel app. Warm cream paper,
// terracotta and tile blue instead of teal, a serif heading font (Fraunces). An illustrated
// header (never behind numbers), the cat peeking over the Balance, and one timeline that
// mixes charges and Repayments in date order instead of separate lists.
import { formatAmount } from "../expenses";
import { dateRange, formatDate } from "../trips";
import { Cat } from "./Cat";
import { balance, conductorName, expenses, trip, viewerName } from "./data";

const serif = { fontFamily: "'Fraunces', Georgia, serif" };
const ink = "text-[#1f2a44]";

const categoryMark: Record<string, string> = {
  Lodging: "🛏",
  Flights: "✈",
  Trains: "🚆",
  Activities: "🍷",
  Other: "✦",
};

type Entry =
  | { kind: "charge"; date: string; id: string; title: string; sub: string; amount: number; mark: string }
  | { kind: "repayment"; date: string; id: string; title: string; sub: string; amount: number };

export function VariantB() {
  const left = balance.balance;
  const entries: Entry[] = [
    ...expenses.expenses.map(
      (e): Entry => ({
        kind: "charge",
        date: e.dateCharged,
        id: e.id,
        title: e.description,
        sub: `${e.category} · your Share of ${formatAmount(e.total)}`,
        amount: e.myShare,
        mark: categoryMark[e.category] ?? "✦",
      }),
    ),
    ...balance.repayments.map(
      (r): Entry => ({
        kind: "repayment",
        date: r.date,
        id: r.id,
        title: `You paid ${conductorName}`,
        sub: [r.method, r.note].filter(Boolean).join(" · "),
        amount: r.amount,
      }),
    ),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className={`min-h-screen bg-[#fbf5ea] pb-24 ${ink}`}>
      <Postcard />

      <main className="mx-auto max-w-md px-5">
        <div className="-mt-10 rounded-3xl bg-[#fffdf8] px-5 pb-5 pt-6 shadow-[0_6px_0_#1f2a44] ring-2 ring-[#1f2a44]">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#c2502e]">
            {dateRange(trip.startDate, trip.endDate)}
          </p>
          <h1 style={serif} className="mt-1 text-4xl font-bold leading-tight">
            {trip.name}
          </h1>
          <p className="mt-1 text-sm opacity-70">
            with {trip.roster.filter((t) => t.name !== viewerName).map((t) => t.name).join(", ")}
          </p>
        </div>

        <section aria-label="My Balance" className="relative mt-10">
          <Cat fur="#c2502e" stripes="#fbf5ea" className="absolute -top-9 right-6 h-12 w-12" />
          <div className="rounded-3xl bg-[#2b5aa6] p-5 text-white">
            <p style={serif} className="text-lg leading-snug">
              {viewerName}, you've paid <b>{formatAmount(balance.totalRepaid)}</b> of your{" "}
              <b>{formatAmount(balance.totalShares)}</b>.
            </p>
            <p className="mt-4 text-sm opacity-80">Still to send {conductorName}</p>
            <p className="text-5xl font-bold tabular-nums">{formatAmount(left)}</p>
            <p className="mt-1 text-xs uppercase tracking-widest opacity-80">{trip.currency} · {balance.status}</p>
          </div>
          <div className="mt-3 rounded-2xl border-2 border-dashed border-[#c2502e]/50 p-4 text-sm">
            <p style={serif} className="font-semibold text-[#c2502e]">
              How to pay {conductorName}
            </p>
            <p className="mt-1 whitespace-pre-wrap">{trip.howToPay}</p>
          </div>
        </section>

        <section aria-label="Trip log" className="mt-8">
          <h2 style={serif} className="text-2xl font-bold">
            The trip so far
          </h2>
          <ol className="relative mt-4 border-l-2 border-dotted border-[#1f2a44]/30 pl-6">
            {entries.map((entry) => (
              <li key={entry.id} className="relative mb-5">
                <span
                  className={`absolute -left-[37px] flex h-7 w-7 items-center justify-center rounded-full text-sm ring-4 ring-[#fbf5ea] ${
                    entry.kind === "charge" ? "bg-[#fde3d6]" : "bg-[#2b5aa6] text-white"
                  }`}
                >
                  {entry.kind === "charge" ? entry.mark : "✓"}
                </span>
                <p className="text-xs font-semibold uppercase tracking-wider opacity-60">{formatDate(entry.date)}</p>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-semibold">{entry.title}</p>
                  <p
                    className={`shrink-0 font-semibold tabular-nums ${
                      entry.kind === "repayment" ? "text-[#2b5aa6]" : ""
                    }`}
                  >
                    {entry.kind === "repayment" ? "−" : ""}
                    {formatAmount(entry.amount)}
                  </p>
                </div>
                {entry.sub && <p className="text-sm opacity-70">{entry.sub}</p>}
              </li>
            ))}
          </ol>
        </section>
      </main>
    </div>
  );
}

/** An illustrated header: tile pattern, sun, hills and a tram. Decoration only, nothing to read on it. */
function Postcard() {
  return (
    <svg viewBox="0 0 400 170" className="block h-44 w-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <pattern id="tiles" width="40" height="40" patternUnits="userSpaceOnUse">
          <rect width="40" height="40" fill="#2b5aa6" />
          <circle cx="20" cy="20" r="11" fill="none" stroke="#fbf5ea" strokeWidth="3" />
          <path d="M20 0 L24 8 L20 16 L16 8 Z M20 24 L24 32 L20 40 L16 32 Z" fill="#fbf5ea" />
          <path d="M0 20 L8 16 L16 20 L8 24 Z M24 20 L32 16 L40 20 L32 24 Z" fill="#fbf5ea" opacity="0.7" />
        </pattern>
      </defs>
      <rect width="400" height="170" fill="url(#tiles)" />
      <rect x="0" y="0" width="400" height="170" fill="#fbf5ea" opacity="0.15" />
      <circle cx="300" cy="70" r="34" fill="#f4b740" />
      <path d="M0 140 Q80 90 160 125 T320 115 T400 120 L400 170 L0 170 Z" fill="#c2502e" />
      <path d="M0 155 Q100 125 200 150 T400 145 L400 170 L0 170 Z" fill="#1f2a44" />
      <g transform="translate(70 112)">
        <rect width="64" height="30" rx="6" fill="#f4b740" stroke="#1f2a44" strokeWidth="3" />
        <rect x="8" y="7" width="12" height="10" fill="#fbf5ea" />
        <rect x="26" y="7" width="12" height="10" fill="#fbf5ea" />
        <rect x="44" y="7" width="12" height="10" fill="#fbf5ea" />
        <line x1="32" y1="0" x2="40" y2="-14" stroke="#1f2a44" strokeWidth="3" />
      </g>
    </svg>
  );
}
