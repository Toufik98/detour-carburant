"""Calcul du détour et classement, en entiers. La version TypeScript relit les mêmes cas : tests/detour_cases.json.

Litres, prix, kilomètres et coût au kilomètre sont en millièmes. Un montant, produit de deux
millièmes, est donc un nombre entier de millionièmes d'euro : aucun arrondi avant l'affichage.
"""
from datetime import datetime, timedelta
from math import asin, cos, floor, radians, sin, sqrt

EARTH_KM = 6371.0088
RADIUS_KM = 10
WARN_AGE = timedelta(days=7)
MAX_AGE = timedelta(days=30)


def thousandths(value) -> int:
    return floor(value * 1000 + 0.5) if isinstance(value, float) else int(value * 1000)


def compute(litres: int, price_from: int, price_to: int, km: int, eur_per_km: int) -> dict:
    """Entrées en millièmes, montants en millionièmes d'euro, seuil en kilomètres."""
    saving, cost = litres * (price_from - price_to), km * eur_per_km
    # Ordre des verdicts : une station pas moins chère le reste, même si le trajet est supposé gratuit.
    case = "no_detour_pays" if saving <= 0 else "km" if eur_per_km else "no_threshold"
    return {"gross_saving": saving, "trip_cost": cost, "balance": saving - cost,
            "threshold_km": max(saving, 0) / (eur_per_km * 1000) if eur_per_km else None, "threshold_case": case}


def distance_km(a: dict, b: dict) -> float:
    """Distance à vol d'oiseau, jamais une distance routière."""
    lat_a, lat_b = radians(a["lat"]), radians(b["lat"])
    h = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin(radians(b["lon"] - a["lon"]) / 2) ** 2
    return 2 * EARTH_KM * asin(sqrt(h))


def age(state: dict, now: datetime) -> timedelta | None:
    return now - datetime.fromisoformat(state["updated_at"]) if state.get("updated_at") else None


def exclusion(station: dict, fuel: str, now: datetime) -> str | None:
    """Raison pour laquelle une station n'est pas proposée comme destination."""
    state, closure = station["fuels"][fuel], station["closure"]
    if closure and (closure["until"] is None or datetime.fromisoformat(closure["until"]) > now):
        return "closed"
    if state["status"] != "priced":
        return state["status"]
    if state["outlier"]:
        return "outlier"
    old = age(state, now)
    if old is None or old > MAX_AGE:
        return "too_old"
    if station["motorway"]:
        return "motorway"
    return "no_position" if station["lat"] is None else None


def rank(stations: list[dict], origin_id: str, fuel: str, litres: int, eur_per_km: int, now: datetime,
         typed_km: dict[str, int] | None = None) -> list[dict]:
    """Stations moins chères à 10 km au plus, par solde décroissant puis par kilomètres croissants.

    Kilomètres : ceux saisis pour la station (typed_km, en millièmes), sinon l'aller-retour à vol d'oiseau.
    """
    typed_km = typed_km or {}
    origin = next(station for station in stations if station["id"] == origin_id)
    if origin["fuels"][fuel]["status"] != "priced" or origin["lat"] is None:
        return []
    price_from = thousandths(origin["fuels"][fuel]["price"])
    found = []
    for station in stations:
        if station["id"] == origin_id or exclusion(station, fuel, now):
            continue
        price_to = thousandths(station["fuels"][fuel]["price"])
        straight = distance_km(origin, station)
        if price_to >= price_from or straight > RADIUS_KM:
            continue
        km = typed_km.get(station["id"], thousandths(2 * straight))
        found.append({"id": station["id"], "price": price_to, "km": km, "typed": station["id"] in typed_km,
                      **compute(litres, price_from, price_to, km, eur_per_km)})
    return sorted(found, key=lambda row: (-row["balance"], row["km"], int(row["id"])))


def recommended(ranking: list[dict]) -> dict | None:
    """Aucune station si le meilleur solde est nul ou négatif."""
    return ranking[0] if ranking and ranking[0]["balance"] > 0 else None
