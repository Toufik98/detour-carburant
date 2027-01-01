"""API de lecture. Chaque requête lit /data/current : une bascule est visible tout de suite."""
import hashlib
import json
import os
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi import Path as PathParameter
from pydantic import BaseModel, ConfigDict, Field

from . import detour
from .importer import state

STALE_AFTER = timedelta(hours=2)
# Les fichiers changent au plus une fois par heure ; ensuite, l'ETag évite de les renvoyer.
CACHE = "public, max-age=300"
router = APIRouter()


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Closure(Model):
    """Fermeture en cours à l'heure de l'import."""
    type: Literal["temporary", "permanent"]
    from_: Annotated[datetime | None, Field(alias="from")]
    until: datetime | None


class Fuel(Model):
    """price, updated_at et outlier : seulement si status vaut priced. since : seulement pour shortage."""
    status: Literal["priced", "shortage", "not_sold", "unknown"]
    price: Annotated[float, Field(description="Euros par litre, trois décimales exactes")] = None
    updated_at: Annotated[datetime | None, Field(description="null : date illisible, prix non classable")] = None
    outlier: Annotated[bool, Field(description="Plus d'un tiers sous la médiane nationale, ou de moitié au-dessus")] = None
    since: datetime = None


class Station(Model):
    id: Annotated[str, Field(description="Texte : le producteur perd parfois le zéro initial")]
    postcode: str
    city: str
    address: str
    lat: float | None
    lon: float | None
    motorway: bool
    closure: Closure | None
    fuels: dict[Literal["Gazole", "SP95", "E85", "GPLc", "E10", "SP98"], Fuel]


class Department(Model):
    """Stations du département, plus celles à 10 km ou moins de l'une d'elles."""
    department: str
    file_time: Annotated[datetime | None, Field(description="Heure du fichier d'où viennent ces prix, même servis par un cache")]
    stations: list[Station]


class Place(Model):
    postcode: str
    city: str
    department: str
    stations: int


class Rules(Model):
    radius_km: int
    warn_after_days: int
    unranked_after_days: int
    stale_after_hours: int


class LosingTrips(Model):
    eur_per_km: float
    losing: int
    percent: float
    other_neighbour_pays: int | None


class Findings(Model):
    """Constats figés à leur date : ils ne suivent pas les imports."""
    as_of: datetime
    fuel: str
    litres: int
    stations_with_cheaper_neighbour: int
    trips: list[LosingTrips]
    prices: int
    percent_older_than_7_days: float


class Source(Model):
    checked_at: Annotated[datetime | None, Field(description="Dernière lecture réussie et acceptée, réponse 304 comprise ; null si elle est inconnue")]
    status: Annotated[Literal["ok", "unavailable", "refused"], Field(
        description="unavailable : en panne au dernier import ; refused : lisible, mais trop d'informations perdues. Le dernier fichier accepté reste alors servi")]


class Sources(Model):
    prices: Source
    closures: Source


class Meta(Model):
    snapshot: str
    file_time: Annotated[datetime | None, Field(description="Heure du fichier des prix chez le producteur")]
    closures_file_time: Annotated[datetime | None, Field(description="Heure du fichier des fermetures. Elle n'avance plus si ce fichier est en panne chez le producteur ; les prix, si")]
    checked_at: Annotated[datetime, Field(description="Dernière vérification réussie des prix, réponse 304 comprise")]
    sources: Sources
    stale: bool
    sample: Annotated[bool, Field(description="Vrai si l'application sert l'extrait de test")]
    medians: Annotated[dict[str, float], Field(description="Médiane nationale par carburant, en euros par litre")]
    stations: int
    prices: int
    rules: Rules
    findings: Findings
    attribution: str


class Detour(Model):
    """Montants exacts en euros : l'arrondi appartient à l'affichage."""
    gross_saving: float
    trip_cost: float
    balance: float
    threshold_km: Annotated[float | None, Field(description="null si le coût au kilomètre est nul")]
    threshold_case: Literal["km", "no_detour_pays", "no_threshold"]


FINDINGS = {
    "as_of": "2026-12-31T11:40:36+01:00", "fuel": "Gazole", "litres": 40, "stations_with_cheaper_neighbour": 5001,
    "trips": [{"eur_per_km": 0.2, "losing": 2489, "percent": 49.8, "other_neighbour_pays": 372},
              {"eur_per_km": 0.1, "losing": 1467, "percent": 29.3, "other_neighbour_pays": None}],
    "prices": 9656, "percent_older_than_7_days": 25.8,
}


def now() -> datetime:
    return datetime.now(UTC)


def current() -> Path:
    return (Path(os.environ.get("DATA_DIR", "/data")) / "current").resolve()


def read_meta() -> tuple[str, dict] | None:
    folder = current()
    try:
        return folder.name, json.loads((folder / "meta.json").read_text())
    except FileNotFoundError:
        return None


def is_stale(meta: dict) -> bool:
    return now() - datetime.fromisoformat(meta["checked_at"]) > STALE_AFTER


def snapshot() -> dict | None:
    """Pour /health. extracted_at est la dernière vérification réussie."""
    found = read_meta()
    if not found:
        return None
    name, meta = found
    return {"snapshot": name, "extracted_at": meta["checked_at"], "stale": is_stale(meta)}


def missing() -> HTTPException:
    return HTTPException(503, "Aucune donnée importée", {"Cache-Control": "no-store"})


def prepared(request: Request, path: str, media_type: str, **headers: str) -> Response:
    """Fichier de l'instantané, avec un ETag tiré du contenu : un import sans effet ne vide pas les caches."""
    folder = current()
    try:
        content = (folder / path).read_bytes()
    except FileNotFoundError:
        if (folder / "meta.json").exists():
            raise HTTPException(404, "Département inconnu") from None
        raise missing() from None
    etag = f'"{hashlib.sha256(content).hexdigest()[:32]}"'
    headers |= {"ETag": etag, "Cache-Control": CACHE}
    asked = [tag.strip().removeprefix("W/") for tag in request.headers.get("if-none-match", "").split(",")]
    if etag in asked or "*" in asked:
        return Response(status_code=304, headers=headers)
    return Response(content, media_type=media_type, headers=headers)


NO_DATA = {503: {"description": "Aucune donnée importée"}}
UNKNOWN = NO_DATA | {404: {"description": "Département inconnu"}}
Code = Annotated[str, PathParameter(pattern="^[0-9]{2}$", description="Deux premiers chiffres du code postal, 20 pour la Corse")]


@router.get("/meta", response_model=Meta, responses=NO_DATA)
def meta(response: Response) -> dict:
    found = read_meta()
    if not found:
        raise missing()
    name, data = found
    response.headers["Cache-Control"] = "no-cache"
    return {
        "snapshot": name, "stale": is_stale(data), "findings": FINDINGS,
        **{key: data[key] for key in ("file_time", "closures_file_time", "checked_at", "sample", "medians")},
        "sources": {"prices": state(data, "instantane"), "closures": state(data, "quotidien")},
        "stations": data["counts"]["stations"], "prices": data["counts"]["prices"],
        "rules": {"radius_km": detour.RADIUS_KM, "warn_after_days": detour.WARN_AGE.days,
                  "unranked_after_days": detour.MAX_AGE.days, "stale_after_hours": STALE_AFTER.seconds // 3600},
        "attribution": "Prix des carburants, DGCCRF, Licence Ouverte v2.0",
    }


@router.get("/places", response_model=list[Place], responses=NO_DATA)
def places(request: Request) -> Response:
    return prepared(request, "places.json", "application/json")


@router.get("/departments/{code}/stations", response_model=Department, responses=UNKNOWN)
def stations(request: Request, code: Code) -> Response:
    return prepared(request, f"departments/{code}.json", "application/json")


@router.get("/departments/{code}/stations.csv", response_class=Response,
            responses=UNKNOWN | {200: {"content": {"text/csv": {}}, "description": "Une ligne par station et carburant"}})
def stations_csv(request: Request, code: Code) -> Response:
    return prepared(request, f"departments/{code}.csv", "text/csv; charset=utf-8",
                    **{"Content-Disposition": f'attachment; filename="prix-carburants-{code}.csv"'})


def Number(maximum: int, description: str):
    return Annotated[Decimal, Query(ge=0, le=maximum, decimal_places=3, description=description)]


@router.get("/detour", response_model=Detour)
def compute(response: Response,
            litres: Number(1000, "Litres achetés"),
            price_from: Number(10, "Prix de la station de départ, en euros par litre"),
            price_to: Number(10, "Prix de la station visée, en euros par litre"),
            extra_km: Number(5000, "Kilomètres en plus, aller-retour"),
            eur_per_km: Number(10, "Coût supposé du kilomètre, en euros")) -> dict:
    """Calcul de référence, sans lieu. L'interface calcule dans le navigateur et n'appelle pas ce point d'entrée."""
    result = detour.compute(*map(detour.thousandths, (litres, price_from, price_to, extra_km, eur_per_km)))
    response.headers["Cache-Control"] = "public, max-age=86400"
    return result | {key: result[key] / 1_000_000 for key in ("gross_saving", "trip_cost", "balance")}
