import { type ReactNode, useId, useState } from "react";
import { formatAmount, type LinkedPrice } from "./expenses";
import type { Day, Plan } from "./plans";
import { mapLink } from "./stops";
import { formatDay, formatTime } from "./trips";

/** What a list of Plans can add to each one: `controls`, given only to the Conductor, adds its Edit and
 * Delete buttons; `details`, what tapping it opens in place, like its Personal Notes on the Itinerary. */
type Extras = { controls?: (plan: Plan) => ReactNode; details?: (plan: Plan) => ReactNode };

/**
 * Plans by day, the same for everyone on the Trip: each day's heading, then its Plans, the
 * untimed ones first. A place opens a map.
 */
export function PlanDays({ days, controls, details }: { days: Day[] } & Extras) {
  return (
    <div className="space-y-3">
      {days.map((day) => (
        <div key={day.date}>
          <h4 className="text-xs font-bold text-muted">{formatDay(day.date)}</h4>
          <ul className="mt-1 space-y-2">
            {day.plans.map((plan) => (
              <li key={plan.id}>
                <PlanRow plan={plan} controls={controls} details={details} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** The Travel Plans drawn between two Stops on the day the group moves from one to the next. */
export function TravelPlans({ plans, controls, details }: { plans: Plan[] } & Extras) {
  return (
    <ul className="space-y-2 border-l-2 border-dashed border-line py-1 pl-4 text-sm">
      {plans.map((plan) => (
        <li key={plan.id}>
          <span className="text-xs font-bold text-muted">{formatDay(plan.date)}</span>
          <PlanRow plan={plan} controls={controls} details={details} />
        </li>
      ))}
    </ul>
  );
}

/**
 * One Plan: its time, title, place, note and linked price. With `details`, tapping its time and title
 * opens them below it, and tapping again closes them; there's no Plan page.
 */
export function PlanRow({ plan, controls, details }: { plan: Plan } & Extras) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const heading = (
    <>
      {/* The space keeps the time and title apart in the button's name, "10:30 AM Boat tour"; the gap only spaces them on screen. */}
      {plan.time && <span className="shrink-0 tabular-nums text-muted">{formatTime(plan.time)}</span>}{" "}
      <span className="flex-1 font-semibold">
        {plan.travel && <span aria-hidden="true">✈︎ </span>}
        {plan.title}
      </span>
    </>
  );
  return (
    <div className="text-sm">
      {details ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen(!open)}
          className="flex w-full gap-2 text-left"
        >
          {heading}
          <span aria-hidden="true" className={`text-muted transition-transform ${open ? "rotate-90" : ""}`}>
            ›
          </span>
        </button>
      ) : (
        <div className="flex gap-2">{heading}</div>
      )}
      {plan.place && (
        <a href={mapLink(plan.place)} target="_blank" rel="noopener noreferrer" className="block text-brand underline">
          {plan.place}
        </a>
      )}
      {plan.note && <p className="whitespace-pre-wrap text-muted">{plan.note}</p>}
      {plan.expense && <Price price={plan.expense} />}
      {details && open && <div id={detailsId}>{details(plan)}</div>}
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
