"""The demo stage's seed data, and the reset that puts it back every night.

The seed is one made-up Trip. Its Conductor and one of its Travelers are the
demo users that the "Try as" buttons sign in as. Every name, email and amount
is fictional: the other Travelers' emails are at example.com, which is
reserved and belongs to nobody.

The seed is written the way the app would send it: request bodies that go
through the API's own checks (Shares add up to the total, and so on). So a
seed that breaks a money rule fails the same way a bad request would.

Dates are counted from the day of the reset, so the Trip is always a couple
of months away and its bookings a few weeks old.
"""

import json
import os
import secrets
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from travel_tabby_api import accounts, expense_details, repayment_details, roster, store, trip_details

CONDUCTOR = "Morgan"
TRAVELER = "Jamie"
OTHERS = {"Lena": "lena@example.com", "Omar": "omar@example.com", "Priya": "priya@example.com", "Theo": "theo@example.com"}


class NotTheDemo(Exception):
    """A reset was asked for on a stage other than the demo. It deletes everything, so it refuses."""


@dataclass(frozen=True)
class Seed:
    trip: store.Trip
    expenses: list[store.Expense]
    repayments: list[store.Repayment]


@dataclass(frozen=True)
class Reset:
    seed: Seed
    accounts_deleted: int
    """Sign-in accounts visitors made (by adding Travelers) that the reset removed."""


def handler(event: object, context: object) -> dict:
    """Lambda entry point: run nightly by a schedule, or by hand with `make reset-demo`."""
    done = reset(datetime.now(UTC).date())
    seed = done.seed
    summary = {
        "reset": "done",
        "trip": seed.trip.name,
        "travelers": len(seed.trip.travelers),
        "expenses": len(seed.expenses),
        "repayments": len(seed.repayments),
        "accountsDeleted": done.accounts_deleted,
    }
    print(json.dumps(summary))  # one line in CloudWatch Logs per reset
    return summary


def reset(today: date) -> Reset:
    """Put the demo table back to the seed, wiping whatever visitors did, and
    delete every sign-in account in the demo pool but the two demo users.

    A visitor signed in as the demo Conductor can add a Traveler with any real
    email, which gives that person an account in the demo pool. The demo pool
    can't email codes, but those accounts shouldn't outlive the night either.

    The seed is built and checked before anything is deleted, so a seed that
    breaks a rule leaves the demo as it was rather than empty. Building it
    also makes sure both demo users have an account.

    Only ever deployed to the demo stage; the check here is a second lock.
    """
    if os.environ.get("STAGE") != "demo":
        raise NotTheDemo(f"refusing to reset stage {os.environ.get('STAGE')!r}: only the demo is reset")
    seed = build(today)
    store.delete_everything()
    store.create_trip(seed.trip)
    for expense in seed.expenses:
        store.add_expense(seed.trip.id, expense)
    for repayment in seed.repayments:
        store.add_repayment(seed.trip.id, repayment)
    demo_users = {os.environ["DEMO_CONDUCTOR_EMAIL"], os.environ["DEMO_TRAVELER_EMAIL"]}
    return Reset(seed=seed, accounts_deleted=accounts.delete_all_except(demo_users))


def build(today: date) -> Seed:
    """The seed for a reset on this day, checked by the same rules as a real request.
    Raises BadRequest if any of it breaks one."""
    now = datetime.now(UTC).isoformat()

    def day(offset: int) -> str:
        return (today + timedelta(days=offset)).isoformat()

    start = today + timedelta(days=60)
    new = trip_details.new_trip(
        {
            "name": "Lisbon & Porto",
            "startDate": start.isoformat(),
            "endDate": (start + timedelta(days=8)).isoformat(),
            "currency": "USD",
            "howToPay": "Venmo or Zelle to Morgan, or cash at the next dinner. (It's a demo: no money moves.)",
            "conductorName": CONDUCTOR,
        }
    )
    conductor_email = os.environ["DEMO_CONDUCTOR_EMAIL"]
    traveler_email = os.environ["DEMO_TRAVELER_EMAIL"]
    travelers = [
        store.Traveler(
            id=_new_id(),
            name=new.conductor_name,
            email=conductor_email,
            is_conductor=True,
            cognito_sub=accounts.account_for(conductor_email),
        )
    ]
    for name, email in {TRAVELER: traveler_email, **OTHERS}.items():
        checked = roster.new_traveler({"name": name, "email": email})
        travelers.append(
            store.Traveler(
                id=_new_id(),
                name=checked.name,
                email=checked.email,
                is_conductor=False,
                # Only the demo users sign in; the made-up Travelers need no account.
                cognito_sub=accounts.account_for(checked.email) if checked.email == traveler_email else None,
            )
        )
    trip = store.Trip(
        id=_new_id(),
        name=new.details.name,
        start_date=new.details.start_date,
        end_date=new.details.end_date,
        currency=new.currency,
        how_to_pay=new.details.how_to_pay,
        created_at=now,
        travelers=travelers,
    )

    ids = {t.name: t.id for t in travelers}
    expenses = []
    for body in _expense_bodies(ids, day):
        details = expense_details.expense(body, travelers)
        expenses.append(
            store.Expense(
                id=_new_id(),
                description=details.description,
                date_charged=details.date_charged,
                total=details.total,
                category=details.category,
                booking_ref=details.booking_ref,
                private_note=details.private_note,
                last_updated=now,
                shares=[store.Share(s.traveler, s.amount) for s in details.shares],
            )
        )
    repayments = []
    for body in _repayment_bodies(ids, day):
        details = repayment_details.repayment(body, travelers)
        repayments.append(
            store.Repayment(
                id=_new_id(),
                traveler_id=details.traveler_id,
                amount=details.amount,
                date=details.date,
                method=details.method,
                note=details.note,
                last_updated=now,
            )
        )
    return Seed(trip=trip, expenses=expenses, repayments=repayments)


def _expense_bodies(ids: dict[str, str], day) -> list[dict]:
    """The seed's Expenses, as the Conductor would send them. Amounts in cents."""
    everyone = list(ids.values())
    return [
        {
            "description": "Apartment in Alfama, 4 nights",
            "dateCharged": day(-75),
            "total": 2148_37,  # doesn't split evenly 6 ways: Morgan's Share takes the leftover cent
            "category": "Lodging",
            "bookingRef": "Confirmation DEMO-4821",
            "privateNote": "Free cancellation until 30 days before.",
            "evenAmong": everyone,
        },
        {
            "description": "Guesthouse in Porto, 3 nights",
            "dateCharged": day(-68),
            "total": 1312_50,
            "category": "Lodging",
            "bookingRef": "Confirmation DEMO-7730",
            "evenAmong": everyone,
        },
        {
            "description": "Award flights: taxes and fees",
            "dateCharged": day(-61),
            "total": 172_80,
            "category": "Flights",
            "bookingRef": "Record locator DEMO42",
            "privateNote": "Paid with points; only the taxes are owed.",
            "evenAmong": [ids[CONDUCTOR], ids[TRAVELER]],
        },
        {
            "description": "Lisbon to Porto train",
            "dateCharged": day(-40),
            "total": 197_40,
            "category": "Trains",
            "evenAmong": everyone,
        },
        {
            "description": "Douro Valley wine tour",
            "dateCharged": day(-33),
            "total": 425_00,
            "category": "Activities",
            "privateNote": "Omar is driving, so no tastings for him. Lena is skipping it.",
            "shares": [
                {"travelerId": ids[CONDUCTOR], "amount": 95_00},
                {"travelerId": ids[TRAVELER], "amount": 95_00},
                {"travelerId": ids["Priya"], "amount": 95_00},
                {"travelerId": ids["Theo"], "amount": 95_00},
                {"travelerId": ids["Omar"], "amount": 45_00},
            ],
        },
        {
            "description": "Sintra palace tickets",
            "dateCharged": day(-21),
            "total": 78_00,
            "category": "Activities",
            "evenAmong": [ids[CONDUCTOR], ids[TRAVELER], ids["Priya"], ids["Lena"]],
        },
        {
            "description": "Extra checked bag for Theo",
            "dateCharged": day(-14),
            "total": 65_00,
            "category": "Other",
            "evenAmong": [ids["Theo"]],
        },
    ]


def _repayment_bodies(ids: dict[str, str], day) -> list[dict]:
    """The seed's Repayments. With the Expenses above, they leave each Repayment Status on show:
    Jamie and Omar have Partially paid, Priya has Paid (to the cent), Theo has a Credit
    (he rounded up), and Lena is Unpaid."""
    return [
        {"travelerId": ids[TRAVELER], "amount": 400_00, "date": day(-50), "method": "Zelle", "note": "First half"},
        {"travelerId": ids["Priya"], "amount": 400_00, "date": day(-55), "method": "Venmo"},
        {"travelerId": ids["Priya"], "amount": 324_21, "date": day(-10), "method": "Venmo", "note": "The rest"},
        {"travelerId": ids["Theo"], "amount": 800_00, "date": day(-9), "method": "Cash", "note": "Rounded up"},
        {"travelerId": ids["Omar"], "amount": 250_00, "date": day(-30), "method": "Venmo"},
    ]


def _new_id() -> str:
    return secrets.token_urlsafe(12)
