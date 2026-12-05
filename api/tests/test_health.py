from conftest import Api


def test_health_reports_ok_and_an_active_table(api: Api):
    response = api("GET", "/api/health")

    assert response.status == 200
    assert response.body == {"status": "ok", "stage": "test", "table": "ACTIVE"}


def test_health_needs_no_identity_but_accepts_one(api: Api):
    # The harness pattern for later, protected routes: pass verified claims.
    response = api("GET", "/api/health", claims={"sub": "traveler-1", "email": "traveler@example.com"})

    assert response.status == 200
    assert response.body["status"] == "ok"


def test_health_reports_an_unreachable_table(api: Api, monkeypatch):
    monkeypatch.setenv("TABLE_NAME", "no-such-table")

    response = api("GET", "/api/health")

    assert response.status == 503
    assert response.body == {"status": "error", "stage": "test", "table": "unreachable"}


def test_unknown_route_is_not_found(api: Api):
    response = api("GET", "/api/nope")

    assert response.status == 404
    assert response.body == {"error": "not found"}
