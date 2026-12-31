"""Contrat de l'API : schémas, limites, caches, D11 et D13."""
import csv
import io
from datetime import timedelta

import pytest
from conftest import NOW
from fastapi.testclient import TestClient

from app import features, importer
from app.main import app

API = "/api/v1"
VALID = {"litres": 40, "price_from": 1.9, "price_to": 1.85, "extra_km": 12, "eur_per_km": 0.2}


def test_without_data(data):
    client = TestClient(app)
    for path in ("/meta", "/places", "/departments/26/stations", "/departments/26/stations.csv"):
        answer = client.get(API + path)
        assert answer.status_code == 503 and answer.headers["cache-control"] == "no-store"
    assert client.get("/health").json()["data"] is None
    assert client.get(f"{API}/detour", params=VALID).status_code == 200


def test_answers_match_the_schema(client):
    features.Meta.model_validate(client.get(f"{API}/meta").json())
    for place in client.get(f"{API}/places").json():
        features.Place.model_validate(place)
    departments = {place["department"] for place in client.get(f"{API}/places").json()}
    for code in departments:
        features.Department.model_validate(client.get(f"{API}/departments/{code}/stations").json())
    assert {"01", "06", "26", "95"} <= departments


def test_openapi(client):
    schema = client.get("/api/openapi.json").json()
    assert schema["servers"] == [{"url": "/projects/detour-carburant/"}]
    assert set(schema["paths"]) == {"/health", *(API + path for path in (
        "/meta", "/places", "/detour", "/departments/{code}/stations", "/departments/{code}/stations.csv"))}
    assert set(schema["components"]["schemas"]["Closure"]["properties"]) == {"type", "from", "until"}


def test_contract_example(station):
    """L'exemple de la définition produit. D11 : l'heure de Paris est écrite avec son décalage."""
    found = station("26000013", "26")
    assert found["fuels"].pop("Gazole") == {
        "status": "priced", "price": 1.898, "updated_at": "2026-12-31T09:59:36+01:00", "outlier": False}
    found.pop("fuels")
    assert found == {"id": "26000013", "postcode": "26000", "city": "VALENCE", "address": "362 rue Faventines",
                     "lat": 44.912, "lon": 4.914, "motorway": False, "closure": None}


def test_prices_carry_the_time_of_their_file(client):
    """L'heure voyage avec les prix : un département en cache ne peut pas recevoir l'heure d'un autre fichier."""
    time = client.get(f"{API}/meta").json()["file_time"]
    assert time and client.get(f"{API}/departments/26/stations").json()["file_time"] == time


def test_lost_zero(client):
    """« 1430003 » a perdu son zéro : le département vient du code postal."""
    assert [s["id"] for s in client.get(f"{API}/departments/01/stations").json()["stations"]] == ["1430003"]


def test_stale_after_two_hours(client, data, producer, monkeypatch):
    """D13 : une réponse 304 compte comme une vérification réussie ; une panne garde les données."""
    def state(clock):
        monkeypatch.setattr(features, "now", lambda: clock)
        return client.get(f"{API}/meta").json()["stale"], client.get("/health").json()["data"]["stale"]

    assert state(NOW + timedelta(hours=2)) == (False, False)
    assert state(NOW + timedelta(hours=2, seconds=1)) == (True, True)
    assert client.get(f"{API}/departments/26/stations").status_code == 200
    importer.publish(data, NOW + timedelta(hours=2))
    assert producer.answers[-2:] == [304, 304]
    assert state(NOW + timedelta(hours=4)) == (False, False)
    meta = client.get(f"{API}/meta").json()
    assert meta["file_time"] == "2026-12-31T11:40:36+01:00" and meta["checked_at"] == "2026-12-31T12:40:36Z"


def test_cache(client, data):
    url = f"{API}/departments/26/stations"
    first = client.get(url)
    assert first.headers["cache-control"] == "public, max-age=300"
    for asked in (first.headers["etag"], f'"autre", W/{first.headers["etag"]}'):
        again = client.get(url, headers={"If-None-Match": asked})
        assert again.status_code == 304 and not again.content and again.headers["etag"] == first.headers["etag"]
    importer.publish(data, NOW)
    assert client.get(url).headers["etag"] == first.headers["etag"]
    assert client.get(url, headers={"If-None-Match": '"autre"'}).status_code == 200
    assert client.get(f"{API}/meta").headers["cache-control"] == "no-cache"


def test_csv(client):
    answer = client.get(f"{API}/departments/26/stations.csv")
    assert answer.headers["content-type"] == "text/csv; charset=utf-8" and "attachment" in answer.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(answer.content.decode("utf-8-sig"))))
    stations = client.get(f"{API}/departments/26/stations").json()["stations"]
    assert len(rows) == 6 * len(stations)
    row = next(row for row in rows if row["id"] == "26000013" and row["fuel"] == "Gazole")
    assert row["price_eur_per_litre"] == "1.898" and row["updated_at"] == "2026-12-31T09:59:36+01:00"


@pytest.mark.parametrize(("code", "status"), [("27", 404), ("2", 422), ("026", 422), ("2A", 422), ("٢٦", 422), ("..", 404),
                                              ("%2e%2e%2fmeta", 404)])
def test_department_code(client, code, status):
    assert client.get(f"{API}/departments/{code}/stations").status_code == status


def test_detour(client):
    answer = client.get(f"{API}/detour", params=VALID)
    assert answer.json() == {"gross_saving": 2.0, "trip_cost": 2.4, "balance": -0.4, "threshold_km": 10.0, "threshold_case": "km"}
    free = client.get(f"{API}/detour", params=VALID | {"eur_per_km": 0}).json()
    assert free["threshold_km"] is None and free["threshold_case"] == "no_threshold"


@pytest.mark.parametrize("name", VALID)
@pytest.mark.parametrize("value", ["-1", "-0.001", "abc", "", "NaN", "Infinity", "-Infinity", "1e999", "99999999", "1.2345", "0,5", None])
def test_detour_limits(client, name, value):
    params = {key: item for key, item in (VALID | {name: value}).items() if item is not None}
    assert client.get(f"{API}/detour", params=params).status_code == 422
