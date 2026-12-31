"""D1 à D6, D16 à D18 : calcul et classement, sur les cas que la version TypeScript relira."""
import json
from datetime import datetime
from pathlib import Path

import pytest

from app.detour import (
    WARN_AGE,
    age,
    compute,
    distance_km,
    exclusion,
    rank,
    recommended,
    thousandths,
)

CASES = json.loads(Path(__file__).with_name("detour_cases.json").read_text())
REFERENCE = json.loads(Path(__file__).with_name("reference").joinpath("attendus.json").read_text())
NOW = datetime.fromisoformat(CASES["now"])
STATIONS = {station["id"]: station for station in CASES["stations"]}
UNITS = {"gross_saving": 1_000_000, "trip_cost": 1_000_000, "balance": 1_000_000, "price": 1000, "km": 1000}


def ranking(case: dict) -> list[dict]:
    return rank(CASES["stations"], case["origin"], case["fuel"], thousandths(case["litres"]),
                thousandths(case["eur_per_km"]), NOW, {k: thousandths(v) for k, v in case["typed_km"].items()})


@pytest.mark.parametrize("case", CASES["detour"])
def test_compute(case):
    result = compute(*(thousandths(case[key]) for key in ("litres", "price_from", "price_to", "extra_km", "eur_per_km")))
    assert {key: value / UNITS[key] if key in UNITS else value for key, value in result.items()} == case["expected"]


@pytest.mark.parametrize("case", CASES["rankings"], ids=lambda case: case["name"])
def test_ranking(case):
    found = ranking(case)
    best = recommended(found)
    assert (best and best["id"]) == case["recommended"]
    for row in case["rows"]:
        actual = found[row.pop("rank") - 1]
        for key, expected in row.items():
            value = actual[key] / UNITS[key] if key in UNITS else actual[key]
            if isinstance(expected, float) or key in UNITS:
                value = round(value, 1 if key in ("km", "threshold_km") else 3 if key == "price" else 2)
            assert value == expected, (row["id"], key)


def test_price_order_would_fail():
    """D16 : un tri par prix placerait en tête une station qui fait perdre."""
    found = ranking(next(case for case in CASES["rankings"] if case["name"].startswith("D16")))
    assert min(found, key=lambda row: row["price"])["balance"] < 0 < found[0]["balance"]


@pytest.mark.parametrize("case", CASES["exclusions"], ids=lambda case: f"{case['station']} {case['fuel']}")
def test_exclusion(case):
    assert exclusion(STATIONS[case["station"]], case["fuel"], NOW) == case["reason"]


@pytest.mark.parametrize("case", CASES["warnings"], ids=lambda case: case["station"])
def test_old_price_warning(case):
    assert (age(STATIONS[case["station"]]["fuels"][case["fuel"]], NOW) > WARN_AGE) is case["warn"]


def test_distances():
    """D12."""
    known = [pair for pair in REFERENCE["distances"] if {pair["id_a"], pair["id_b"]} <= STATIONS.keys()]
    assert len(known) == 5
    for pair in known:
        assert distance_km(STATIONS[pair["id_a"]], STATIONS[pair["id_b"]]) == pytest.approx(pair["km"], abs=0.001)


@pytest.mark.parametrize("case", REFERENCE["calcul_detour"])
def test_reference_compute(case):
    """Mêmes résultats que l'exploration, écrite séparément."""
    result = compute(*(thousandths(value) for value in (
        case["litres"], 2 + case["ecart_eur_litre"], 2, case["km_supplementaires"], case["euros_par_km"])))
    assert (result["balance"] / 1_000_000, result["threshold_km"]) == (case["solde"], case["seuil_km"])
    sign = (result["balance"] > 0) - (result["balance"] < 0)
    assert {1: "gain", 0: "équilibre", -1: "perte"}[sign] == case["verdict"]
