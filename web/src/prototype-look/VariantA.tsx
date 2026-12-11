// PROTOTYPE (#32) Variant A, "Calm ledger": a calm money app. System fonts, keeps the teal,
// one long scroll of white cards. Big Balance up top; Expenses as a ledger grouped by Category.
// The cat is only the small logo in the top bar.
import { formatAmount } from "../expenses";
import { dateRange, formatDate } from "../trips";
import { Cat } from "./Cat";
import { balance, expenses, trip, viewerName } from "./data";

const card = "rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200";

export function VariantA() {
  const paidPct = Math.round((balance.totalRepaid / balance.totalShares) * 100);
  const byCategory = expenses.byCategory.map(({ category, amount }) => ({
    category,
    amount,
    items: expenses.expenses.filter((e) => e.category === category),
  }));

  return (
    <div className="min-h-screen bg-stone-100 pb-24 text-stone-900">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-md items-center gap-2 px-5 py-3">
          <Cat fur="#0f766e" stripes="#ffffff" className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-tight">Travel Tabby</span>
          <span className="ml-auto text-sm text-stone-500">{viewerName}</span>
        </div>
      </header>

      <main className="mx-auto max-w-md space-y-4 px-5 pt-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{trip.name}</h1>
          <p className="text-sm text-stone-500">
            {dateRange(trip.startDate, trip.endDate)} · {trip.currency}
          </p>
        </div>

        <section className={card} aria-label="My Balance">
          <div className="flex items-start justify-between">
            <p className="text-sm text-stone-500">You owe</p>
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
              {balance.status}
            </span>
          </div>
          <p className="mt-1 text-4xl font-semibold tabular-nums tracking-tight">
            <span className="text-2xl text-stone-400">$</span>
            {formatAmount(balance.balance)}
          </p>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-stone-100">
            <div className="h-full rounded-full bg-teal-700" style={{ width: `${paidPct}%` }} />
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-stone-500">Your Shares</dt>
              <dd className="font-medium tabular-nums">{formatAmount(balance.totalShares)}</dd>
            </div>
            <div className="text-right">
              <dt className="text-stone-500">Repaid · {paidPct}%</dt>
              <dd className="font-medium tabular-nums">{formatAmount(balance.totalRepaid)}</dd>
            </div>
          </dl>
        </section>

        <section className={card} aria-label="How to pay">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">How to pay Sam</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm">{trip.howToPay}</p>
        </section>

        <section className={card} aria-label="Your Repayments">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">Your Repayments</h2>
          <ul className="mt-2 divide-y divide-stone-100">
            {balance.repayments.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between py-2 text-sm">
                <span>
                  {formatDate(r.date)} <span className="text-stone-500">· {r.method}</span>
                  {r.note && <span className="block text-xs text-stone-500">{r.note}</span>}
                </span>
                <span className="font-medium tabular-nums text-teal-700">−{formatAmount(r.amount)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={card} aria-label="Your Expenses">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">Your Expenses</h2>
          {byCategory.map(({ category, amount, items }) => (
            <div key={category} className="mt-4">
              <div className="flex justify-between border-b border-stone-200 pb-1 text-sm font-semibold">
                <span>{category}</span>
                <span className="tabular-nums">{formatAmount(amount)}</span>
              </div>
              <ul>
                {items.map((e) => (
                  <li key={e.id} className="flex justify-between gap-3 py-2 text-sm">
                    <span>
                      {e.description}
                      <span className="block text-xs text-stone-500">
                        {formatDate(e.dateCharged)} · of {formatAmount(e.total)}
                      </span>
                    </span>
                    <span className="tabular-nums">{formatAmount(e.myShare)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-3 flex justify-between border-t-2 border-stone-900 pt-2 text-sm font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{formatAmount(balance.totalShares)}</span>
          </div>
        </section>

        <section className={card} aria-label="Roster">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">Who's going</h2>
          <p className="mt-2 text-sm">{trip.roster.map((t) => t.name).join(", ")}</p>
        </section>
      </main>
    </div>
  );
}
