from conftest import Api

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}


def test_signed_in_person_with_no_trips_gets_an_empty_list(api: Api):
    response = api("GET", "/api/trips", claims=OWNER)

    assert response.status == 200
    assert response.body == {"trips": []}


def test_trips_need_a_signed_in_person(api: Api):
    response = api("GET", "/api/trips")

    assert response.status == 401
