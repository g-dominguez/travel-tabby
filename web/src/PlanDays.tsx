import type { ReactNode } from "react";
import { formatAmount, type LinkedPrice } from "./expenses";
import type { Day, Plan } from "./plans";
import { mapLink } from "./stops";
import { formatDay, formatTime } from "./trips";

/**
 * Plans by day, the same for everyone on the Trip: each day's heading, then its Plans, the
 * untimed ones first. A place opens a map. `controls`, given only to the Conductor, adds a
 * Plan's Edit and Delete buttons.
 */
export function PlanDays({ days, controls }: { days: Day[]; controls?: (plan: Plan) => ReactNode }) {
  return (
    <div className="space-y-3">
      {days.map((day) => (
        <div key={day.date}>
          <h4 className="text-xs font-bold text-muted">{formatDay(day.date)}</h4>
          <ul className="mt-1 space-y-2">
            {day.plans.map((plan) => (
              <li key={plan.id}>
                <PlanRow plan={plan} controls={controls} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** The Travel Plans drawn between two Stops on the day the group moves from one to the next. */
export function TravelPlans({ plans, controls }: { plans: Plan[]; controls?: (plan: Plan) => ReactNode }) {
  return (
    <ul className="space-y-2 border-l-2 border-dashed border-line py-1 pl-4 text-sm">
      {plans.map((plan) => (
        <li key={plan.id}>
          <span className="text-xs font-bold text-muted">{formatDay(plan.date)}</span>
          <PlanRow plan={plan} controls={controls} />
        </li>
      ))}
    </ul>
  );
}

/** One Plan: its time, title, place, note and linked price. */
export function PlanRow({ plan, controls }: { plan: Plan; controls?: (plan: Plan) => ReactNode }) {
  return (
    <div className="text-sm">
      <div className="flex gap-2">
        {plan.time && <span className="shrink-0 tabular-nums text-muted">{formatTime(plan.time)}</span>}
        <span className="font-semibold">
          {plan.travel && <span aria-hidden="true">✈︎ </span>}
          {plan.title}
        </span>
      </div>
      {plan.place && (
        <a href={mapLink(plan.place)} target="_blank" rel="noopener noreferrer" className="block text-brand underline">
          {plan.place}
        </a>
      )}
      {plan.note && <p className="whitespace-pre-wrap text-muted">{plan.note}</p>}
      {plan.expense && <Price price={plan.expense} />}
      {controls && <div className="mt-1 flex justify-end gap-2">{controls(plan)}</div>}
    </div>
  );
}

/** A linked Expense's total and the viewer's own Share. The API sends a price only to the Conductor
 * and to Travelers with a Share in it, and leaves out myShare for a Conductor with no Share. */
export function Price({ price }: { price: LinkedPrice }) {
  return (
    <p className="tabular-nums text-muted">
      Total {formatAmount(price.total)}
      {price.myShare !== undefined && ` · Your Share ${formatAmount(price.myShare)}`}
    </p>
  );
}
