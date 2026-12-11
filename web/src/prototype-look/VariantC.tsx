// PROTOTYPE (#32) Variant C, "Boarding pass": an app-like layout. A bottom tab bar splits the
// Trip into Balance, Expenses and Trip screens instead of one long scroll. Deep navy and
// coral; the Balance is a ticket stub; Expenses filter by Category chips. The cat sits in
// the header and greets you on an empty filter.
import { type CSSProperties, useState } from "react";
import { formatAmount } from "../expenses";
import { dateRange, formatDate } from "../trips";
import { Cat } from "./Cat";
import type { MyBalance } from "../repayments";
import { balance as owing, conductorName, expenses, trip, viewerName } from "./data";
import partyCats from "./party-cats.webp";

// Colour options to compare. Every colour in C comes from these five settings, so in the real
// app they'd be theme colours set once in index.css.
const palettes = {
  "Navy & coral": { brand: "#141a33", accent: "#ff6b4a", muted: "#8a90a6", bg: "#eef0f6", line: "#dfe2ec" },
  "Midnight party": { brand: "#1d1442", accent: "#e8338a", muted: "#8b84a6", bg: "#f1eef8", line: "#e0daee" },
  "Tabby orange": { brand: "#2b1d14", accent: "#d9700f", muted: "#9a8c7e", bg: "#f6f1ea", line: "#e8dfd3" },
  "Teal (today's)": { brand: "#0f2e2c", accent: "#0d9488", muted: "#7f948f", bg: "#eef4f3", line: "#d9e6e3" },
};
type PaletteName = keyof typeof palettes;

// Picture options to compare.
const arts = {
  none: "No picture",
  pattern: "Paw-print pattern in the header",
  banner: "Party cats above the Balance",
  paid: "Party cats only once you've paid",
} as const;
type Art = keyof typeof arts;

/** Faint paw prints, drawn in code: a few hundred bytes, sharp at any size. */
const pawPattern = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='56' height='56' fill='white' fill-opacity='0.08'>
    <g transform='translate(8 8) rotate(-15)'><ellipse cx='10' cy='14' rx='6' ry='5'/><circle cx='3' cy='6' r='2.4'/><circle cx='8' cy='2.5' r='2.4'/><circle cx='14' cy='2.5' r='2.4'/><circle cx='18.5' cy='6.5' r='2.4'/></g>
    <g transform='translate(34 32) rotate(20)'><ellipse cx='10' cy='14' rx='6' ry='5'/><circle cx='3' cy='6' r='2.4'/><circle cx='8' cy='2.5' r='2.4'/><circle cx='14' cy='2.5' r='2.4'/><circle cx='18.5' cy='6.5' r='2.4'/></g>
  </svg>`,
)}")`;

/** The same Traveler after their last Repayment: what the "paid" picture option celebrates. */
const paidUp: MyBalance = {
  ...owing,
  totalRepaid: owing.totalShares,
  balance: 0,
  status: "Paid",
  repayments: [
    { id: "r3", amount: owing.balance, date: "2027-04-02", method: "Venmo", note: "The rest!", lastUpdated: "2027-04-02T18:00:00Z" },
    ...owing.repayments,
  ],
};

function useParam<T extends string>(name: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (new URLSearchParams(location.search).get(name) as T) ?? fallback);
  return [
    value,
    (next) => {
      const url = new URL(location.href);
      url.searchParams.set(name, next);
      history.replaceState(null, "", url);
      setValue(next);
    },
  ];
}

type Tab = "Balance" | "Expenses" | "Trip";
const navy = "var(--brand)";
const coral = "var(--accent)";

export function VariantC() {
  const [tab, setTab] = useState<Tab>("Balance");
  const [palette, setPalette] = useParam<PaletteName>("palette", "Navy & coral");
  const [art, setArt] = useParam<Art>("art", "none");
  const colours = palettes[palette] ?? palettes["Navy & coral"];
  const vars = Object.fromEntries(Object.entries(colours).map(([k, v]) => [`--${k}`, v])) as CSSProperties;
  return (
    <div style={vars} className="min-h-screen bg-[var(--bg)] pb-40 text-[var(--brand)]">
      <LookPanel palette={palette} setPalette={setPalette} art={art} setArt={setArt} />
      <header
        style={{ background: navy, backgroundImage: art === "pattern" ? pawPattern : undefined }}
        className="text-white"
      >
        <div className="mx-auto flex max-w-md items-center gap-3 px-5 pb-5 pt-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: coral }}>
            <Cat fur={navy} stripes={coral} className="h-7 w-7" />
          </div>
          <div>
            <p className="text-lg font-bold leading-tight">{trip.name}</p>
            <p className="text-xs text-white/60">{dateRange(trip.startDate, trip.endDate)}</p>
          </div>
          <span className="ml-auto rounded-full bg-white/10 px-3 py-1 text-xs">{viewerName}</span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-5 pt-5">
        {tab === "Balance" && <BalanceTab art={art} />}
        {tab === "Expenses" && <ExpensesTab />}
        {tab === "Trip" && <TripTab />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-black/5 bg-white pb-16">
        <div className="mx-auto grid max-w-md grid-cols-3">
          {(["Balance", "Expenses", "Trip"] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className="flex flex-col items-center gap-1 py-3 text-xs font-semibold"
              style={{ color: tab === t ? coral : "var(--muted)" }}
            >
              <span className="h-1 w-6 rounded-full" style={{ background: tab === t ? coral : "transparent" }} />
              {t}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function BalanceTab({ art }: { art: Art }) {
  const balance = art === "paid" ? paidUp : owing;
  return (
    <>
      {art === "banner" && (
        <img src={partyCats} alt="" className="mb-4 h-36 w-full rounded-3xl object-cover object-[50%_75%] shadow-lg" />
      )}
      {art === "paid" && (
        <section aria-label="Paid up" className="mb-4 overflow-hidden rounded-3xl bg-white shadow-lg">
          <img src={partyCats} alt="Six tabby cats dancing at a beach party" className="h-44 w-full object-cover object-[50%_75%]" />
          <p className="px-5 py-4 text-center text-lg font-bold">You're all square with {conductorName}!</p>
        </section>
      )}
      {/* The ticket: main part, perforation, stub. */}
      <section aria-label="My Balance" className="overflow-hidden rounded-3xl bg-white shadow-lg">
        <div className="p-5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]">
            <span>Balance due</span>
            <span>{trip.currency}</span>
          </div>
          <p className="mt-2 font-mono text-5xl font-bold tabular-nums tracking-tight">{formatAmount(balance.balance)}</p>
          <p className="mt-1 text-sm text-[var(--muted)]">to {conductorName}</p>
        </div>
        <div className="relative flex items-center">
          <span className="absolute -left-3 h-6 w-6 rounded-full bg-[var(--bg)]" />
          <span className="mx-4 w-full border-t-2 border-dashed border-[var(--line)]" />
          <span className="absolute -right-3 h-6 w-6 rounded-full bg-[var(--bg)]" />
        </div>
        <div className="grid grid-cols-3 gap-2 p-5 text-center">
          <Stub label="Shares" value={formatAmount(balance.totalShares)} />
          <Stub label="Repaid" value={formatAmount(balance.totalRepaid)} />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--muted)]">Status</p>
            <p className="mt-1 rounded-full px-2 py-0.5 text-xs font-bold text-white" style={{ background: coral }}>
              {balance.status}
            </p>
          </div>
        </div>
      </section>

      <section aria-label="How to pay" className="mt-4 rounded-3xl p-5 text-white" style={{ background: navy }}>
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/60">How to pay</p>
        <p className="mt-2 whitespace-pre-wrap text-sm">{trip.howToPay}</p>
      </section>

      <h2 className="mt-6 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]">Your Repayments</h2>
      <ul className="mt-2 space-y-2">
        {balance.repayments.map((r) => (
          <li key={r.id} className="flex items-center gap-3 rounded-2xl bg-white p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e3f6ec] text-sm font-bold text-[#1a7f4b]">
              ✓
            </span>
            <span className="flex-1 text-sm">
              <span className="font-semibold">{r.method}</span>
              <span className="block text-xs text-[var(--muted)]">
                {formatDate(r.date)}
                {r.note && ` · ${r.note}`}
              </span>
            </span>
            <span className="font-mono font-bold tabular-nums">{formatAmount(r.amount)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Stub({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--muted)]">{label}</p>
      <p className="mt-1 font-mono text-sm font-bold tabular-nums">{value}</p>
    </div>
  );
}

function ExpensesTab() {
  const [filter, setFilter] = useState<string | null>(null);
  const options = ["Lodging", "Flights", "Trains", "Activities", "Other"];
  const shown = expenses.expenses.filter((e) => !filter || e.category === filter);
  const subtotal = shown.reduce((sum, e) => sum + e.myShare, 0);
  // With no filter, the list is grouped under a heading per Category, each with its subtotal.
  const groups = (filter ? [filter] : options)
    .map((name) => ({ name, items: shown.filter((e) => e.category === name) }))
    .filter((g) => g.items.length > 0);

  return (
    <>
      <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
        {[null, ...options].map((c) => (
          <button
            key={c ?? "All"}
            type="button"
            onClick={() => setFilter(c)}
            className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold"
            style={filter === c ? { background: navy, color: "white" } : { background: "white", color: navy }}
          >
            {c ?? "All"}
          </button>
        ))}
      </div>

      <p className="mt-4 flex justify-between text-sm">
        <span className="text-[var(--muted)]">{shown.length} Expenses</span>
        <span className="font-mono font-bold tabular-nums">Your Shares {formatAmount(subtotal)}</span>
      </p>

      {shown.length === 0 ? (
        <div className="mt-10 flex flex-col items-center text-center text-sm text-[var(--muted)]">
          <Cat fur="var(--line)" stripes="var(--bg)" className="h-16 w-16" />
          <p className="mt-2">Nothing in {filter} yet.</p>
        </div>
      ) : (
        groups.map((group) => (
        <section key={group.name} aria-label={group.name}>
        <h3 className="mt-5 flex justify-between text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]">
          <span>{group.name}</span>
          <span className="font-mono tabular-nums">
            {formatAmount(group.items.reduce((sum, e) => sum + e.myShare, 0))}
          </span>
        </h3>
        <ul className="mt-2 space-y-2">
          {group.items.map((e) => (
            <li key={e.id} className="rounded-2xl bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{e.description}</p>
                  <p className="text-xs text-[var(--muted)]">
                    Charged {formatDate(e.dateCharged)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono font-bold tabular-nums">{formatAmount(e.myShare)}</p>
                  <p className="font-mono text-xs text-[var(--muted)] tabular-nums">of {formatAmount(e.total)}</p>
                </div>
              </div>
              {e.bookingRef && (
                <p className="mt-2 inline-block rounded-md bg-[var(--bg)] px-2 py-1 font-mono text-xs">{e.bookingRef}</p>
              )}
            </li>
          ))}
        </ul>
        </section>
        ))
      )}
    </>
  );
}

function TripTab() {
  return (
    <>
      <section className="rounded-3xl bg-white p-5">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]">Travelers</p>
        <ul className="mt-3 grid grid-cols-3 gap-3">
          {trip.roster.map((t) => (
            <li key={t.name} className="flex flex-col items-center gap-1 text-sm">
              <span
                className="flex h-12 w-12 items-center justify-center rounded-full text-lg font-bold text-white"
                style={{ background: t.name === conductorName ? coral : navy }}
              >
                {t.name[0]}
              </span>
              {t.name}
              {t.name === conductorName && <span className="-mt-1 text-[10px] text-[var(--muted)]">Conductor</span>}
            </li>
          ))}
        </ul>
      </section>
      <section className="mt-4 rounded-3xl bg-white p-5 text-sm">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]">Dates</p>
        <p className="mt-1 font-semibold">{dateRange(trip.startDate, trip.endDate)}</p>
        <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]">Currency</p>
        <p className="mt-1 font-semibold">{trip.currency}</p>
      </section>
    </>
  );
}


/** PROTOTYPE controls for colour and picture. Top right, dev server only. */
function LookPanel(props: {
  palette: PaletteName;
  setPalette: (p: PaletteName) => void;
  art: Art;
  setArt: (a: Art) => void;
}) {
  if (!import.meta.env.DEV) return null;
  const select = "mt-0.5 w-full rounded bg-white/10 px-1 py-1 text-white";
  return (
    <div className="fixed right-3 top-20 z-50 w-56 rounded-xl bg-black p-3 font-mono text-[11px] text-white shadow-2xl ring-2 ring-fuchsia-500">
      <p className="mb-2 font-bold">PROTOTYPE look</p>
      <label className="block">
        Colours
        <select value={props.palette} onChange={(e) => props.setPalette(e.target.value as PaletteName)} className={select}>
          {Object.keys(palettes).map((p) => (
            <option key={p} className="text-black">{p}</option>
          ))}
        </select>
      </label>
      <label className="mt-2 block">
        Picture
        <select value={props.art} onChange={(e) => props.setArt(e.target.value as Art)} className={select}>
          {Object.entries(arts).map(([key, label]) => (
            <option key={key} value={key} className="text-black">{label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
