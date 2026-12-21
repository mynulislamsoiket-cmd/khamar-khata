"""Uses an isolated schema in a disposable test database."""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from main import app, connect, today
from manage import setup


@pytest.fixture(scope="module")
def clients():
    url = os.environ["TEST_DATABASE_URL"]
    schema = "farm_test_" + uuid4().hex
    with (
        psycopg.connect(url, autocommit=True) as control,
        pytest.MonkeyPatch.context() as mp,
    ):
        control.execute("CREATE SCHEMA " + schema)
        mp.setenv(
            "DATABASE_URL",
            psycopg.conninfo.make_conninfo(url, options="-csearch_path=" + schema),
        )
        try:
            with connect() as db:
                setup(db, "Example", "Manager", "admin", "sample-only-password")
            admin, worker = [
                TestClient(
                    app, base_url="https://testserver", headers={"x-khamar": "1"}
                )
                for _ in range(2)
            ]

            def auth(c, name):
                assert (
                    c.post(
                        "/api/login",
                        json={"username": name, "password": "sample-only-password"},
                    ).status_code
                    == 200
                )

            auth(admin, "admin")
            assert (
                admin.post(
                    "/api/staff",
                    json={
                        "name": "Staff",
                        "username": "staff",
                        "password": "sample-only-password",
                    },
                ).status_code
                == 200
            )
            auth(worker, "staff")
            yield admin, worker
        finally:
            control.execute("DROP SCHEMA " + schema + " CASCADE")


@pytest.fixture(autouse=True)
def fresh(clients):
    with connect() as db:
        db.execute("TRUNCATE movements")


def entry(item="feed", kind="add", qty="10", offset=0):
    return {
        "request_id": str(uuid4()),
        "item": item,
        "kind": kind,
        "quantity": qty,
        "day": (today() + timedelta(days=offset)).isoformat(),
    }


def post(c, *args):
    return c.post("/api/entries", json=entry(*args))


def test_roles(clients):
    admin, worker = clients
    assert TestClient(app).get("/api/me").status_code == 401
    assert worker.get("/api/staff").status_code == 403
    assert (
        worker.post("/api/farm", json={"name": "Other", "threshold": 1}).status_code
        == 403
    )
    assert post(worker, "egg", "add", 10, -1).status_code == 400
    assert post(admin, "egg", "add", 10, 1).status_code == 400
    assert post(worker, "egg", "add", 1.5).status_code == 400
    assert post(worker, "duck", "use", 1).status_code == 400
    assert post(worker, "feed", "waste", -1).status_code == 422
    assert post(worker, "feed", "add", 0.001).status_code == 422


def test_stock_and_reports(clients):
    admin, worker = clients
    assert post(admin, "feed", "add", 10, -1).is_success
    assert post(worker, "feed", "use", "7.15").is_success
    assert post(worker, "feed", "waste", "2.85").is_success
    assert post(worker, "feed", "remove", "0.01").status_code == 409
    d = today().isoformat()
    summary = admin.get("/api/summary", params={"day": d, "days": 1}).json()["rows"]
    assert {r["kind"]: float(r["qty"]) for r in summary} == {
        "add": 10,
        "use": 7.15,
        "waste": 2.85,
    }
    assert len(admin.get("/api/log", params={"start": d, "end": d}).json()) == 2


def test_retry_and_corrections(clients):
    admin, worker = clients
    e = entry("duck", "add", 5, -2)
    r = admin.post("/api/entries", json=e)
    assert r.is_success and r.json() == admin.post("/api/entries", json=e).json()
    removal = post(worker, "duck", "remove", 4)
    assert removal.is_success
    assert post(admin, "duck", "remove", 2, -1).status_code == 409

    def void(c, response):
        return c.post(
            f"/api/entries/{response.json()['id']}/void", json={"reason": "Test"}
        )

    assert void(worker, removal).status_code == 403
    assert void(admin, r).status_code == 409
    assert void(admin, removal).is_success
    assert void(admin, r).is_success


def test_concurrent_deductions(clients):
    assert post(clients[0]).is_success
    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(lambda c: post(c, "feed", "use", 7).status_code, clients))
    assert sorted(codes) == [200, 409]


def test_deactivation(clients):
    admin, worker = clients
    item = admin.get("/api/staff").json()[0]
    try:
        assert admin.post("/api/staff", json={**item, "active": False}).is_success
        assert worker.get("/api/me").status_code == 401
    finally:
        admin.post("/api/staff", json=item)
        worker.post(
            "/api/login", json={"username": "staff", "password": "sample-only-password"}
        )
