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

The itinerary (ADR 0008) goes in before the Expenses, because most Expenses
link to a Stop or Plan and a link needs its Stop or Plan to exist. One link is
there to show a rule: Theo's checked bag is linked to the flight home, and the
demo Traveler has no Share in it, so "Try as Traveler" shows that Plan with no
price.
"""

import json
import os
import secrets
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from travel_tabby_api import (
    accounts,
    expense_details,
    plan_details,
    repayment_details,
    roster,
    stop_details,
    store,
    trip_details,
)

CONDUCTOR = "Morgan"
TRAVELER = "Jamie"
OTHERS = {"Lena": "lena@example.com", "Omar": "omar@example.com", "Priya": "priya@example.com", "Theo": "theo@example.com"}


class NotTheDemo(Exception):
    """A reset was asked for on a stage other than the demo. It deletes everything, so it refuses."""


@dataclass(frozen=True)
class Seed:
    trip: store.Trip
    stops: list[store.Stop]
    plans: list[store.Plan]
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
        "stops": len(seed.stops),
        "plans": len(seed.plans),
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
    for stop in seed.stops:
        store.add_stop(seed.trip.id, stop)
    for plan in seed.plans:
        store.add_plan(seed.trip.id, plan)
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
            "endDate": (start + timedelta(days=7)).isoformat(),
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

    def trip_day(offset: int) -> str:
        return (start + timedelta(days=offset)).isoformat()

    stops: list[store.Stop] = []
    for body, group in _stop_bodies(trip_day):
        details = stop_details.stop(body, trip, stops)
        stops.append(
            store.Stop(
                id=_new_id(),
                name=details.name,
                arrival_date=details.arrival_date,
                departure_date=details.departure_date,
                group_details=stop_details.group_details(group),
            )
        )
    plans = []
    for body in _plan_bodies(trip_day):
        details = plan_details.plan(body)
        plans.append(
            store.Plan(
                id=_new_id(),
                title=details.title,
                date=details.date,
                time=details.time,
                place=details.place,
                note=details.note,
                travel=details.travel,
            )
        )
    links = {s.name: {"stopId": s.id} for s in stops} | {p.title: {"planId": p.id} for p in plans}

    ids = {t.name: t.id for t in travelers}
    expenses: list[store.Expense] = []
    for body in _expense_bodies(ids, day):
        link = _LINKS.get(body["description"])
        if link:
            body = body | links[link]
        details = expense_details.expense(body, travelers)
        expense_id = _new_id()
        expense_details.check_link(details, expense_id, stops, plans, expenses)
        expenses.append(
            store.Expense(
                id=expense_id,
                description=details.description,
                date_charged=details.date_charged,
                total=details.total,
                category=details.category,
                booking_ref=details.booking_ref,
                private_note=details.private_note,
                last_updated=now,
                shares=[store.Share(s.traveler, s.amount) for s in details.shares],
                stop_id=details.stop_id,
                plan_id=details.plan_id,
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
    return Seed(trip=trip, stops=stops, plans=plans, expenses=expenses, repayments=repayments)


def _stop_bodies(trip_day) -> list[tuple[dict, dict]]:
    """The seed's Stops and their Group Details, as the Conductor would send them.
    trip_day(0) is the Trip's first day. Porto's arrival is Lisbon's departure: a shared travel day."""
    return [
        (
            {"name": "Lisbon", "arrivalDate": trip_day(0), "departureDate": trip_day(4)},
            {
                "lodgingName": "Apartment in Alfama",
                "address": "Rua dos Remédios 21, 1100-445 Lisboa",
                "checkIn": "15:00",
                "checkOut": "11:00",
                "wifiName": "AlfamaGuest",
                "wifiPassword": "sardinhas-demo-2027",
                "notes": "Key box by the blue door, code 4821. Third floor, no lift: pack light.",
            },
        ),
        (
            {"name": "Porto", "arrivalDate": trip_day(4), "departureDate": trip_day(7)},
            {
                "lodgingName": "Guesthouse in Porto",
                "address": "Rua das Flores 88, 4050-265 Porto",
                "checkIn": "14:00",
                "checkOut": "10:30",
                "wifiName": "Flores88",
                "wifiPassword": "francesinha-demo",
                "notes": "Ring the bell marked Reception. Breakfast is 8 to 10 on the terrace.",
            },
        ),
    ]


def _plan_bodies(trip_day) -> list[dict]:
    """The seed's Plans: some timed, some not, and Travel between the Stops (ADR 0008)."""
    return [
        {
            "title": "Fly into Lisbon",
            "date": trip_day(0),
            "time": "09:40",
            "place": "Lisbon Airport (LIS)",
            "note": "Meet at baggage claim. We'll take two taxis to the apartment.",
            "travel": True,
        },
        {"title": "Welcome dinner", "date": trip_day(0), "time": "20:00", "place": "Largo do Chafariz de Dentro"},
        {"title": "Belém and the riverside walk", "date": trip_day(1), "note": "No fixed time: pastries first, then the river."},
        {
            "title": "Day trip to Sintra",
            "date": trip_day(2),
            "time": "09:30",
            "place": "Rossio station",
            "note": "Palace tickets are booked for 11:00. Wear good shoes.",
        },
        {"title": "Train to Porto", "date": trip_day(4), "time": "11:09", "place": "Santa Apolónia station", "travel": True},
        {
            "title": "Douro Valley wine tour",
            "date": trip_day(5),
            "time": "08:45",
            "place": "Pickup outside the guesthouse",
            "note": "Lunch at the vineyard is included.",
        },
        {"title": "Port cellars in Gaia", "date": trip_day(6), "note": "Walk over the bridge whenever you're ready."},
        {
            "title": "Fly home",
            "date": trip_day(7),
            "time": "13:15",
            "place": "Porto Airport (OPO)",
            "note": "Theo, your extra checked bag is paid for.",
            "travel": True,
        },
    ]


# Which Stop (by name) or Plan (by title) each seeded Expense links to, by its description.
_LINKS = {
    "Apartment in Alfama, 4 nights": "Lisbon",
    "Guesthouse in Porto, 3 nights": "Porto",
    "Award flights: taxes and fees": "Fly into Lisbon",
    "Lisbon to Porto train": "Train to Porto",
    "Douro Valley wine tour": "Douro Valley wine tour",
    "Sintra palace tickets": "Day trip to Sintra",
    # Jamie, the demo Traveler, has no Share in this one: the price stays hidden from them.
    "Extra checked bag for Theo": "Fly home",
}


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
