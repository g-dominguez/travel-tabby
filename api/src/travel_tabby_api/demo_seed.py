"""The demo stage's seed data, and the reset that puts it back every night.

The seed is one made-up Trip. Its Conductor and two of its Travelers (Jamie,
and Priya as "another Traveler") are the demo users that the "Try as" buttons
sign in as. Every name, email and amount is fictional: the other Travelers'
emails are at example.com, which is reserved and belongs to nobody.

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

Release B (ADR 0009) adds what Travelers write themselves: Personal Notes on the
Trip, Stops and Plans, Checklist items, and the Conductor's Group Items with some
ticks. Each is a mix of Private and Shared, from the demo Traveler and others, so
"Try as Traveler" shows both kinds and never another Traveler's Private writing.
They go in last, since a note needs its Stop or Plan and every author must be on
the Trip.

ADR 0012 adds Expenses that Travelers paid, and a Repayment between two Travelers, so
"Try as Traveler" shows lines both ways: Jamie owes the Conductor and Lena, Priya owes Jamie,
and Jamie is settled up with Omar. The Conductor has no Share in any of them, so none shows
on the Conductor's screens, and the Conductor's lines are as they were.

Demo visitors all sign in as the same three users, so whatever one writes the next
one sees until the nightly reset, which deletes everything and reseeds.
"""

import json
import os
import secrets
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from travel_tabby_api import (
    accounts,
    checklist_details,
    expense_details,
    note_details,
    plan_details,
    repayment_details,
    roster,
    stop_details,
    store,
    trip_details,
)

CONDUCTOR = "Morgan"
TRAVELER = "Jamie"
SECOND_TRAVELER = "Priya"
"""The second demo Traveler, behind "Try as another Traveler": the other side of a debt with Jamie."""
OTHERS = {"Lena": "lena@example.com", "Omar": "omar@example.com", "Theo": "theo@example.com"}

DYNAMODB_ACTIONS = frozenset(
    {
        "dynamodb:Scan",
        "dynamodb:BatchWriteItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        # Personal Notes, Checklist items and ticks are each written with a check, in the
        # same transaction, that their author is an active Traveler on the Trip.
        "dynamodb:ConditionCheckItem",
    }
)
"""What IAM must let the reset do to the table. The reset's role is granted exactly these
(infra/tests checks), and a test records every call a real reset makes against this (#114)."""


class NotTheDemo(Exception):
    """A reset was asked for on a stage other than the demo. It deletes everything, so it refuses."""


@dataclass(frozen=True)
class SeededNote:
    on: str
    """What it's on: store.TRIP_NOTES, or a Stop's or Plan's sort key (store.stop_notes, store.plan_notes)."""
    note: store.PersonalNote


@dataclass(frozen=True)
class Seed:
    trip: store.Trip
    stops: list[store.Stop]
    plans: list[store.Plan]
    expenses: list[store.Expense]
    repayments: list[store.Repayment]
    notes: list[SeededNote]
    checklist: list[store.ChecklistItem]
    group_items: list[store.GroupItem]
    ticks: list[tuple[str, str]]
    """Who has ticked which Group Item, as (Group Item ID, Traveler ID)."""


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
        "personalNotes": len(seed.notes),
        "checklistItems": len(seed.checklist),
        "groupItems": len(seed.group_items),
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
    for seeded in seed.notes:
        store.add_note(seed.trip.id, seeded.on, seeded.note)
    for item in seed.checklist:
        store.add_checklist_item(seed.trip.id, item)
    for group_item in seed.group_items:
        store.add_group_item(seed.trip.id, group_item)
    for item_id, traveler_id in seed.ticks:
        store.tick_group_item(seed.trip.id, item_id, traveler_id, ticked=True)
    demo_users = {os.environ["DEMO_CONDUCTOR_EMAIL"], os.environ["DEMO_TRAVELER_EMAIL"], os.environ["DEMO_SECOND_TRAVELER_EMAIL"]}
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
    second_traveler_email = os.environ["DEMO_SECOND_TRAVELER_EMAIL"]
    signs_in = {traveler_email, second_traveler_email}
    travelers = [
        store.Traveler(
            id=_new_id(),
            name=new.conductor_name,
            email=conductor_email,
            is_conductor=True,
            cognito_sub=accounts.account_for(conductor_email),
        )
    ]
    # In the roster order the seed has always had: an even split's leftover cents fall back to it.
    others = {TRAVELER: traveler_email, **OTHERS, SECOND_TRAVELER: second_traveler_email}
    for name in [TRAVELER, "Lena", "Omar", SECOND_TRAVELER, "Theo"]:
        email = others[name]
        checked = roster.new_traveler({"name": name, "email": email})
        travelers.append(
            store.Traveler(
                id=_new_id(),
                name=checked.name,
                email=checked.email,
                is_conductor=False,
                # Only the demo users sign in; the made-up Travelers need no account.
                cognito_sub=accounts.account_for(checked.email) if checked.email in signs_in else None,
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
    conductor = next(t.id for t in travelers if t.is_conductor)  # Pre-trip, the Conductor paid everything.
    expenses: list[store.Expense] = []
    for body in _expense_bodies(ids, day):
        link = _LINKS.get(body["description"])
        if link:
            body = body | links[link]
        details = expense_details.expense(body, travelers, payer=conductor)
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
                payer_id=conductor,
            )
        )
    # Then what Travelers paid (ADR 0012), checked as a Traveler's own Add Expense is.
    for payer_name, body in _traveler_expense_bodies(ids, day):
        payer = ids[payer_name]
        details = expense_details.expense(body, travelers, payer=payer, by_conductor=False)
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
                stop_id=details.stop_id,
                plan_id=details.plan_id,
                payer_id=payer,
            )
        )
    repayments = []
    to_conductor = [(CONDUCTOR, body) for body in _repayment_bodies(ids, day)]
    for recipient_name, body in to_conductor + _traveler_repayment_bodies(ids, day):
        recipient = ids[recipient_name]
        details = repayment_details.repayment(body, travelers, recipient=recipient)
        repayments.append(
            store.Repayment(
                id=_new_id(),
                traveler_id=details.traveler_id,
                amount=details.amount,
                date=details.date,
                method=details.method,
                note=details.note,
                last_updated=now,
                recipient_id=recipient,
            )
        )
    notes, checklist, group_items, ticks = _travelers_writing(ids, stops, plans, datetime.now(UTC))
    return Seed(
        trip=trip,
        stops=stops,
        plans=plans,
        expenses=expenses,
        repayments=repayments,
        notes=notes,
        checklist=checklist,
        group_items=group_items,
        ticks=ticks,
    )


def _travelers_writing(
    ids: dict[str, str], stops: list[store.Stop], plans: list[store.Plan], now: datetime
) -> tuple[list[SeededNote], list[store.ChecklistItem], list[store.GroupItem], list[tuple[str, str]]]:
    """The seed's Personal Notes, Checklist items, Group Items and ticks (ADR 0009), each checked
    the way the API checks what a Traveler sends. Checklist and Group Items are a second apart, so
    each list keeps the order written here. Notes say when they were written, so each Notes
    timeline spreads over a few days (ADR 0010)."""
    targets = {TRIP: store.TRIP_NOTES} | {s.name: store.stop_notes(s.id) for s in stops} | {p.title: store.plan_notes(p.id) for p in plans}

    def added(n: int) -> str:
        return (now + timedelta(seconds=n)).isoformat()

    def written(days_ago: int, at: str) -> str:
        hour, minute = map(int, at.split(":"))
        return (now - timedelta(days=days_ago)).replace(hour=hour, minute=minute, second=0, microsecond=0).isoformat()

    notes = []
    for author, on, (days_ago, at), body in _note_bodies():
        details = note_details.note(body)
        note = store.PersonalNote(
            id=_new_id(), author_id=ids[author], text=details.text, shared=details.shared, written_at=written(days_ago, at)
        )
        notes.append(SeededNote(on=targets[on], note=note))

    checklist = []
    for n, (author, body) in enumerate(_checklist_bodies()):
        details = checklist_details.change(body)
        checklist.append(
            store.ChecklistItem(
                id=_new_id(), author_id=ids[author], text=details.text, shared=details.shared, ticked=details.ticked, added_at=added(n)
            )
        )
    group_items = []
    ticks = []
    for n, (body, ticked_by) in enumerate(_group_item_bodies()):
        item = store.GroupItem(id=_new_id(), text=checklist_details.group_item(body), added_at=added(n))
        group_items.append(item)
        ticks += [(item.id, ids[name]) for name in ticked_by]
    return notes, checklist, group_items, ticks


TRIP = "the Trip"
"""Where a seeded note is, when it's on the Trip itself rather than a Stop (by name) or a Plan (by title)."""


def _note_bodies() -> list[tuple[str, str, tuple[int, str], dict]]:
    """The seed's Personal Notes: who wrote each, what it's on, when (days before the reset, and
    the time in UTC), and what they'd send. Every one is at least a day old, so a note a visitor
    adds lands at the bottom of its timeline.

    Jamie, the demo Traveler, has Private and Shared ones on the Trip, a Stop and a Plan, but none
    on "Port cellars in Gaia": the end-to-end test writes there (web/e2e/). Lisbon is the busy
    place: Jamie sees 7 notes there, so its timeline shows "Show 2 earlier notes" (ADR 0010)."""
    private, shared = False, True

    def body(text: str, is_shared: bool) -> dict:
        return {"text": text, "shared": is_shared}

    return [
        # The Trip
        (TRAVELER, TRIP, (5, "20:14"), body("Travel insurance policy DEMO-5512. The claims number is on the back of the card.", private)),
        (CONDUCTOR, TRIP, (4, "08:30"), body("The group chat is the fastest way to reach me on the trip. I'll post each day's plan there by 8.", shared)),
        ("Lena", TRIP, (2, "13:05"), body("Look for a cooking class in Porto for the day I skip the wine tour.", private)),
        # Lisbon: the busy one
        (CONDUCTOR, "Lisbon", (5, "09:12"), body("Check-in is from 3pm\nThe owner meets us at the door with the keys. I'll text the group when we're in the taxi.", shared)),
        ("Priya", "Lisbon", (5, "18:40"), body("There's a bakery two streets down from the apartment that opens at 7. Pastéis de nata for everyone.", shared)),
        (TRAVELER, "Lisbon", (4, "07:55"), body("I'm bringing a travel adapter with three USB ports if anyone needs to charge.", shared)),
        ("Omar", "Lisbon", (4, "21:30"), body("Tram 28 gets packed by 10. If we want to ride it, we go early.", shared)),
        (TRAVELER, "Lisbon", (3, "12:15"), body("Apartment booking LX-30418\nIn case Morgan's phone dies. Owner's number is in the booking email.", private)),
        (
            "Lena",
            "Lisbon",
            (2, "19:02"),
            body(
                "Fado on the first night?\n"
                "There's a small place in Alfama with no cover charge, just dinner. They only seat about twenty, "
                "so I'd book ahead for all six of us. It starts around 9 and runs late, but we can leave whenever. "
                "Reply here if you're in and I'll call them this week.",
                shared,
            ),
        ),
        ("Priya", "Lisbon", (1, "10:48"), body("Get cash for the flea market on Saturday.", private)),
        ("Theo", "Lisbon", (1, "16:20"), body("In for fado. Not in for the tram at 8.", shared)),
        # Porto
        (CONDUCTOR, "Porto", (3, "17:45"), body("Ask the guesthouse about a late checkout on the last day.", private)),
        # Plans
        ("Priya", "Fly into Lisbon", (4, "11:20"), body("Seat 23C. Ask at the gate about moving up front.", private)),
        (TRAVELER, "Day trip to Sintra", (3, "22:10"), body("Pack the rain jacket: Pena Palace is in the clouds half the time.", private)),
        ("Omar", "Day trip to Sintra", (2, "09:40"), body("Trains run every 20 minutes. I'll buy tickets for everyone at the machine.", shared)),
        (CONDUCTOR, "Douro Valley wine tour", (2, "15:00"), body("Bring some cash for tips: the guide doesn't take cards.", shared)),
        ("Theo", "Fly home", (1, "08:25"), body("Taking the metro to the airport at 10:30 if anyone wants to come along.", shared)),
    ]


def _checklist_bodies() -> list[tuple[str, dict]]:
    """The seed's own Checklist items: who wrote each, and the whole item as they'd save it."""
    return [
        (TRAVELER, {"text": "Order euros from the bank", "shared": False, "ticked": True}),
        (TRAVELER, {"text": "Bring the travel adapter", "shared": True, "ticked": False}),
        (TRAVELER, {"text": "Break in the new walking shoes", "shared": False, "ticked": False}),
        (CONDUCTOR, {"text": "Confirm the wine tour headcount", "shared": True, "ticked": False}),
        (CONDUCTOR, {"text": "Print the apartment's check-in details", "shared": False, "ticked": True}),
        ("Priya", {"text": "Buy Lisboa Cards for the trams", "shared": True, "ticked": True}),
        ("Priya", {"text": "Renew my sunglasses prescription", "shared": False, "ticked": False}),
        ("Theo", {"text": "Weigh the checked bag", "shared": True, "ticked": False}),
        ("Lena", {"text": "Ask work about the Friday off", "shared": False, "ticked": False}),
    ]


def _group_item_bodies() -> list[tuple[dict, list[str]]]:
    """The Conductor's Group Items, and who has ticked each. Jamie has ticked one but not the others."""
    return [
        ({"text": "Passport valid 6+ months after the trip"}, [CONDUCTOR, TRAVELER, "Omar", "Priya", "Theo"]),
        ({"text": "Tell your bank you're traveling"}, [CONDUCTOR, "Priya"]),
        ({"text": "Download offline maps of Lisbon and Porto"}, []),
    ]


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
    """The seed's Repayments, all to the Conductor. With the Expenses above, they leave every kind of
    line on show: Jamie and Omar still owe some, Priya is settled up (to the cent), the Conductor
    owes Theo (he rounded up), and Lena hasn't repaid anything."""
    return [
        {"travelerId": ids[TRAVELER], "amount": 400_00, "date": day(-50), "method": "Zelle", "note": "First half"},
        {"travelerId": ids["Priya"], "amount": 400_00, "date": day(-55), "method": "Venmo"},
        {"travelerId": ids["Priya"], "amount": 324_21, "date": day(-10), "method": "Venmo", "note": "The rest"},
        {"travelerId": ids["Theo"], "amount": 800_00, "date": day(-9), "method": "Cash", "note": "Rounded up"},
        {"travelerId": ids["Omar"], "amount": 250_00, "date": day(-30), "method": "Venmo"},
    ]


def _traveler_expense_bodies(ids: dict[str, str], day) -> list[tuple[str, dict]]:
    """Expenses Travelers paid (ADR 0012): who paid each, and what they'd send. The Conductor is in
    none of them, so the Conductor never sees them. Logged before the Trip, since it's weeks away."""
    return [
        (
            TRAVELER,  # Jamie paid: Priya and Omar each owe Jamie a Share
            {
                "description": "Planning dinner at Tasca do Bairro",
                "dateCharged": day(-12),
                "total": 84_60,
                "category": "Food",
                "privateNote": "Put it on the travel card for the points.",
                "evenAmong": [ids[TRAVELER], ids[SECOND_TRAVELER], ids["Omar"]],
            },
        ),
        (
            "Lena",  # someone else paid: Jamie owes Lena
            {
                "description": "Gulbenkian Museum tickets",
                "dateCharged": day(-8),
                "total": 54_00,
                "category": "Activities",
                "evenAmong": [ids["Lena"], ids[TRAVELER], ids[SECOND_TRAVELER]],
            },
        ),
        (
            SECOND_TRAVELER,  # Jamie isn't in this one, so Jamie never sees it
            {
                "description": "Lisboa Cards, 72 hours",
                "dateCharged": day(-6),
                "total": 123_00,
                "category": "Other",
                "evenAmong": [ids[SECOND_TRAVELER], ids["Omar"], ids["Theo"]],
            },
        ),
    ]


def _traveler_repayment_bodies(ids: dict[str, str], day) -> list[tuple[str, dict]]:
    """Repayments between Travelers: who received each (they record it, ADR 0012), and what they'd
    send. Omar repays Jamie his Share of the dinner to the cent, so Jamie is settled up with Omar."""
    return [
        (TRAVELER, {"travelerId": ids["Omar"], "amount": 28_20, "date": day(-10), "method": "Venmo", "note": "Dinner"}),
    ]


def _new_id() -> str:
    return secrets.token_urlsafe(12)
