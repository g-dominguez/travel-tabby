"""Who is calling: verified identity claims in, access decisions out.

In production API Gateway's JWT authorizer has already rejected requests
without a valid token, so a handler only ever sees verified claims. These
tests pass those claims directly (see conftest.py).
"""

import pytest
from conftest import Api

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
TRAVELER = {"sub": "traveler-sub", "email": "traveler@example.com", "email_verified": "true"}


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


def test_protected_route_without_identity_is_unauthorized(api: Api):
    response = api("GET", "/api/me")

    assert response.status == 401
    assert response.body == {"error": "unauthorized"}


def test_signed_in_owner_on_the_allow_list_is_a_conductor(api: Api):
    response = api("GET", "/api/me", claims=OWNER)

    assert response.status == 200
    assert response.body == {"email": "owner@example.com", "isConductor": True}


def test_signed_in_traveler_not_on_the_allow_list_is_not_a_conductor(api: Api):
    response = api("GET", "/api/me", claims=TRAVELER)

    assert response.status == 200
    assert response.body == {"email": "traveler@example.com", "isConductor": False}


def test_allow_list_matches_regardless_of_case_and_spacing(api: Api, monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "someone@example.com, Owner@Example.COM ")

    response = api("GET", "/api/me", claims=OWNER | {"email": "OWNER@example.com"})

    assert response.body["isConductor"] is True


def test_unverified_email_on_the_allow_list_is_not_a_conductor(api: Api):
    # A person can try to change their own email attribute to the owner's.
    # Cognito marks a changed email unverified until they prove they own it.
    response = api("GET", "/api/me", claims=OWNER | {"email_verified": "false"})

    assert response.body["isConductor"] is False


def test_token_without_an_email_is_unauthorized(api: Api):
    # Cognito access tokens pass API Gateway's check too, but carry no email.
    # The app signs requests with the ID token, which does.
    response = api("GET", "/api/me", claims={"sub": "owner-sub", "token_use": "access"})

    assert response.status == 401
