"""A Trip's Forwarding Address (ADR 0007): the private address its Conductor forwards
Booking Confirmations to.

The address is only how an email finds its Trip. It isn't the lock: the email Lambda
(#76) also checks the sender is the Trip's Conductor before anything is made from it.
"""

import secrets
import string

from travel_tabby_api import store

DOMAIN = "in.travel-tabby.com"

ALPHABET = "".join(c for c in string.ascii_lowercase + string.digits if c not in "0o1l")
"""Lowercase letters and digits without look-alikes, so an address read aloud or retyped comes out right."""

LENGTH = 8
"""32 characters, 8 of them: about 1.1 trillion addresses, so strangers can't guess one."""


def new_address() -> str:
    """A fresh random address, like trip-k7m2xq9a@in.travel-tabby.com."""
    return f"trip-{''.join(secrets.choice(ALPHABET) for _ in range(LENGTH))}@{DOMAIN}"


def current(trip_id: str) -> str | None:
    """The Trip's Forwarding Address, or None while forwarding is off."""
    return store.forwarding_address(trip_id)


def replace(trip_id: str) -> str:
    """Give the Trip a new address, retiring its old one (if any) at once. Turning forwarding on is the same."""
    return _change(trip_id, new_address)


def turn_off(trip_id: str) -> None:
    """Retire the Trip's address: it has none until forwarding is turned on again."""
    _change(trip_id, lambda: None)


def _change(trip_id: str, make_new) -> str | None:
    # Another change can land between reading the old address and writing: then read it again.
    for _ in range(3):
        new = make_new()
        try:
            store.replace_forwarding_address(trip_id, current(trip_id), new)
        except store.AddressChanged:
            continue
        return new
    raise store.AddressChanged


def trip_for(address: str) -> str | None:
    """The ID of the Trip this is the current Forwarding Address of, or None: for an address
    that never existed, or one that was replaced or turned off. Capitals don't matter."""
    return store.trip_for_address(address)
