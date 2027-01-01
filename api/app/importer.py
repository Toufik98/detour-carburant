"""Import des deux flux officiels dans un instantané neuf.

  python -m app.importer                    import
  python -m app.importer --restore [nom]    remet en service l'autre instantané gardé, après contrôle
  python -m app.importer --accept fichier   import qui prend « instantane » ou « quotidien » malgré son écart avec celui en service

Une erreur laisse en service l'instantané précédent. L'instantané garde les archives reçues : une réponse
304 le reconstruit à partir d'elles, avec les règles et l'heure du moment. Deux exceptions, où l'archive en
service est reprise et l'autre fichier avance : un quotidien en panne, qui n'apporte que les fermetures, et
un fichier lisible mais vidé d'une partie de son contenu, ou gonflé (voir KEPT et MAX_RISE).
"""
import csv
import fcntl
import hashlib
import io
import json
import os
import re
import resource
import shutil
import sys
import time
import unicodedata
import urllib.error
import urllib.request
import zipfile
from collections import defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from xml.parsers import expat
from zoneinfo import ZoneInfo

from .detour import RADIUS_KM, distance_km

SOURCE = "https://donnees.roulez-eco.fr/opendata"
FEEDS = {"instantane": "instantane_ruptures", "quotidien": "jour"}
FUELS = ["Gazole", "SP95", "E85", "GPLc", "E10", "SP98"]
PARIS = ZoneInfo("Europe/Paris")
# Environ huit fois et quatre fois la taille observée le 31 décembre 2026 (1,2 Mo et 14,6 Mo).
MAX_ARCHIVE = 10_000_000
MAX_XML = 60_000_000
MAX_SECONDS = 180
# Sous ces nombres, le fichier est jugé incomplet (9 846 stations et 33 526 prix observés).
MIN_STATIONS, MIN_PRICES = 8000, 25000
MAX_REJECTED = 0.01
RECENT_SHORTAGE = timedelta(days=30)
# Part, en %, de ce que porte le fichier en service que le suivant doit garder. Mesuré sur les 31 quotidiens de décembre 2026,
# d'un jour au suivant : au moins 99,96 % des identifiants (99,81 % sur le mois), aucune position ni commune perdue,
# au moins 98 % des prix datés (97 % sur le mois), de 54 à 62 stations avec une fermeture (au plus 7 % de moins),
# de 23 829 à 25 369 ruptures (au plus 3 % de moins).
# Les seuils sont larges : ils visent un fichier vidé, pas un jour agité. Un vrai changement se prend avec --accept.
KEPT = {"identifiants": 95, "positions": 95, "communes": 95, "prix datés": 95, "ruptures": 50, "fermetures": 50}
CHECKED = {"instantane": ("identifiants", "positions", "communes", "prix datés", "ruptures"), "quotidien": ("identifiants", "fermetures")}
# Plafond, en %, des ruptures et des fermetures : un faux pic pris pour référence ferait refuser les bons fichiers suivants.
# Plus forte hausse mesurée en un jour : 9 % en décembre 2026, 6 % pendant la pénurie d'octobre 2022 (23 % en sept jours).
# À 150, le retour à la normale passe toujours : 100 pour 150 font 67 %, au-dessus des 50 attendus. À 200, il serait au bord.
MAX_RISE = 150


# ------------------------------------------------------------------ téléchargement
def in_service(name: str, previous: Path) -> tuple[bytes, dict] | None:
    """Archive de l'instantané en service et sa provenance, si elle est intacte et vient du producteur.
    checked_at : dernière fois que le producteur l'a donnée ou confirmée, None si un instantané de la 1.0.5 ne le dit pas."""
    kept = previous / "sources" / f"{name}.zip"
    if not (previous / "meta.json").exists() or not kept.exists():
        return None
    meta = json.loads((previous / "meta.json").read_text())
    raw, known = kept.read_bytes(), meta["sources"][name] | state(meta, name)
    return None if known["http"] is None or digest(raw) != known["sha256"] else (raw, known)


def state(meta: dict, name: str) -> dict:
    """Date et état d'une source. Un instantané de la 1.0.5 ne les écrit pas : son import avait tout vérifié, sauf un quotidien repris."""
    source = meta["sources"][name]
    if "status" in source:
        return {key: source[key] for key in ("checked_at", "status")}
    return {"checked_at": None, "status": "unavailable"} if source["http"] == "repris" else {"checked_at": meta["checked_at"], "status": "ok"}


def fetch(name: str, previous: Path) -> tuple[bytes, dict]:
    """Archive et sa provenance. Sans changement chez le producteur, celles de l'instantané en service."""
    source = os.environ.get("SOURCE_URL") or SOURCE
    if source == "sample":
        raw = pack(Path(__file__).with_name("sample").joinpath(f"{name}.xml").read_bytes())
        return raw, {"etag": None, "last_modified": "Thu, 31 Dec 2026 10:40:36 GMT", "sha256": digest(raw), "http": None}
    kept, known = in_service(name, previous) or (b"", {})
    url = f"{source}/{FEEDS[name]}"
    headers = {"User-Agent": "open-data-import/1.0"}
    if known.get("etag"):
        headers["If-None-Match"] = known["etag"]
    elif known.get("last_modified"):
        headers["If-Modified-Since"] = known["last_modified"]
    deadline = time.monotonic() + MAX_SECONDS
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
            if response.url.split("/")[:3] != url.split("/")[:3]:
                raise ValueError(f"{name} : redirection vers un autre site")
            raw = bytearray()
            while chunk := response.read1(65536):  # read attendrait 65 536 octets, sans regarder l'heure
                raw += chunk
                if len(raw) > MAX_ARCHIVE or time.monotonic() > deadline:
                    raise ValueError(f"{name} : téléchargement trop gros ou trop long")
            expected = response.headers.get("Content-Length")
            if expected and int(expected) != len(raw):
                raise ValueError(f"{name} : téléchargement incomplet")
            return bytes(raw), {"etag": response.headers.get("ETag"), "http": response.status,
                                "last_modified": response.headers.get("Last-Modified"), "sha256": digest(raw)}
    except urllib.error.HTTPError as error:
        if error.code == 304 and known:
            return kept, known | {"http": 304}
        raise


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def pack(xml: bytes) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(zipfile.ZipInfo("extrait.xml", (2026, 12, 31, 10, 40, 36)), xml)
    return buffer.getvalue()


# ------------------------------------------------------------------ lecture
def parse(raw: bytes) -> list[dict]:
    """Stations de l'archive, attributs bruts. Tout DOCTYPE est refusé, donc toute entité déclarée."""
    stations, texts, current = [], [], None

    def start(tag: str, attributes: dict) -> None:
        nonlocal current
        texts.clear()
        if tag == "pdv":
            current = {"adresse": "", "ville": "", "prix": [], "rupture": [], "fermeture": []} | attributes
        elif current is not None and tag in ("prix", "rupture", "fermeture"):
            current[tag].append(attributes)

    def end(tag: str) -> None:
        nonlocal current
        if current is not None and tag in ("adresse", "ville"):
            current[tag] = "".join(texts)
        elif tag == "pdv":
            stations.append(current)
            current = None

    def doctype(*_) -> None:
        raise ValueError("DOCTYPE refusé")

    reader = expat.ParserCreate()
    reader.StartElementHandler, reader.EndElementHandler = start, end
    reader.CharacterDataHandler, reader.StartDoctypeDeclHandler = texts.append, doctype
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries) != 1 or not entries[0].filename.endswith(".xml") or entries[0].file_size > MAX_XML:
            raise ValueError("archive inattendue : un seul fichier XML de taille bornée est admis")
        size = 0
        with archive.open(entries[0]) as file:
            while chunk := file.read(65536):
                size += len(chunk)
                if size > MAX_XML:
                    raise ValueError("archive décompressée trop grande")
                reader.Parse(chunk)
        reader.Parse(b"", True)
    return stations


def published(source: dict) -> str | None:
    return source["last_modified"] and parsedate_to_datetime(source["last_modified"]).astimezone(PARIS).isoformat()


def facts(name: str, stations: list[dict], now: datetime) -> dict[str, set]:
    """Ce que le fichier porte d'utile. Un prix, une rupture ou une fermeture sans date lisible ne compte pas."""
    stations = [pdv for pdv in stations if not pdv.get("cp", "").startswith("99")]
    found = {"identifiants": {pdv.get("id") for pdv in stations},
             "positions": {pdv.get("id") for pdv in stations if position(pdv)[0] is not None},
             "communes": {pdv.get("id") for pdv in stations if clean(pdv["ville"])},
             "prix datés": {(pdv.get("id"), node.get("nom")) for pdv in stations for node in pdv["prix"]
                            if node.get("nom") in FUELS and price_time(node, now)},
             "ruptures": {(pdv.get("id"), node.get("nom"), node.get("debut")) for pdv in stations for node in pdv["rupture"] if moment(node.get("debut"))},
             "fermetures": {pdv.get("id") for pdv in stations if any(moment(node.get("debut")) for node in pdv["fermeture"])}}
    return {fact: found[fact] for fact in CHECKED[name]}


def losses(name: str, stations: list[dict], kept: bytes, now: datetime) -> str:
    """Ce que le nouveau fichier a perdu, ou gagné d'invraisemblable, face à celui en service, ou un texte vide."""
    new, old, lost = facts(name, stations, now), facts(name, parse(kept), now), []
    for fact, known in old.items():
        # Ruptures et fermetures se renouvellent : on compare leur nombre. Une station ou un prix doit être le même.
        counted = fact in ("ruptures", "fermetures")
        left = len(new[fact]) if counted else len(new[fact] & known)
        if 100 * left < KEPT[fact] * len(known):
            lost.append(f"{fact} : {left} pour {len(known)} en service, au moins {KEPT[fact]} % attendus")
        elif counted and known and 100 * left > MAX_RISE * len(known):  # sans rien en service, toute hausse serait refusée
            lost.append(f"{fact} : {left} pour {len(known)} en service, au plus {MAX_RISE} % attendus")
    return " ; ".join(lost)


def refused(name: str, source: dict, stations: list[dict], previous: Path, accepted: str | None, now: datetime) -> tuple[bytes, dict] | None:
    """Archive à reprendre si le fichier reçu s'écarte trop de celui en service, sauf s'il est accepté."""
    kept = in_service(name, previous)
    if not kept or kept[1]["sha256"] == source["sha256"] or not (lost := losses(name, stations, kept[0], now)):
        return None
    if name == accepted:
        print(f"{name} accepté malgré {lost}", file=sys.stderr)
        return None
    print(f"{name} refusé ({lost}) : fichier du {published(kept[1])} gardé, nouvel essai au prochain passage. "
          f"Si le producteur a vraiment changé : python -m app.importer --accept {name}", file=sys.stderr)
    return kept[0], kept[1] | {"http": "repris", "status": "refused", "problem": lost}


def read_daily(previous: Path, minimum: int) -> tuple[bytes, dict, list[dict]]:
    """Quotidien du producteur ou, s'il est en panne, celui en service. Sa provenance reste celle du bon fichier :
    le passage suivant redemande donc le fichier avec le bon ETag."""
    try:
        raw, source = fetch("quotidien", previous)
        stations = parse(raw)
        if len(stations) < minimum:
            raise ValueError(f"fichier incomplet : {len(stations)} stations dans le quotidien")
        published(source)  # une date illisible rend aussi le fichier mauvais
    except Exception as error:
        kept = in_service("quotidien", previous)
        if not kept:
            raise
        problem = f"{type(error).__name__} : {clean(str(error))}"
        raw, source = kept[0], kept[1] | {"http": "repris", "status": "unavailable", "problem": problem}
        stations = parse(raw)
        print(f"quotidien du producteur inutilisable ({problem}) : fermetures du fichier du "
              f"{published(source)} gardées, nouvel essai au prochain passage", file=sys.stderr)
    return raw, source, stations


def moment(text: str | None) -> datetime | None:
    """Heure de Paris sans fuseau dans la source. Une date impossible (0216, 1970) devient inconnue."""
    try:
        value = datetime.fromisoformat(text or "")
    except ValueError:
        return None
    return value.replace(tzinfo=PARIS) if value.tzinfo is None and value.year >= 2000 else None


def price_time(node: dict, now: datetime) -> datetime | None:
    """Date d'un prix. Plus d'un jour dans le futur, elle est fausse : donc inconnue."""
    updated = moment(node.get("maj"))
    return updated if updated and updated <= now + timedelta(days=1) else None


def clean(text: str) -> str:
    return " ".join("".join(c if c.isprintable() else " " for c in text).split())[:200]


def position(pdv: dict) -> tuple[float | None, float | None]:
    try:
        lat, lon = float(pdv["latitude"]) / 100_000, float(pdv["longitude"]) / 100_000
    except (KeyError, ValueError):
        return None, None
    return (round(lat, 6), round(lon, 6)) if 41 <= lat <= 52 and -6 <= lon <= 10 else (None, None)


# ------------------------------------------------------------------ règles
def closure(nodes: list[dict], now: datetime) -> dict | None:
    """Fermeture en cours : commencée, et sans fin ou de fin postérieure à maintenant."""
    active = []
    for node in nodes:
        begin, until = moment(node.get("debut")), moment(node.get("fin"))
        if (begin is None or begin <= now) and (until is None or until > now):
            active.append({"type": "permanent" if node.get("type") == "D" else "temporary",
                           "from": begin and begin.isoformat(), "until": until and until.isoformat()})
    return max(active, key=lambda c: (c["type"] == "permanent", c["until"] is None, c["until"] or ""), default=None)


def fuel_state(price: tuple[int, datetime | None] | None, outages: list[dict], now: datetime) -> dict:
    """État d'un carburant dans l'instantané. Le prix est en millièmes jusqu'à l'écriture."""
    outages = [(moment(o.get("debut")), o.get("type") == "definitive") for o in outages
               if not (moment(o.get("fin")) and moment(o.get("fin")) <= now)]
    # La source répète d'anciennes ruptures : seule la dernière compte.
    begin, definitive = max(outages, key=lambda o: (o[0] is not None, o[0] or now, o[1]), default=(None, False))
    if price and not (begin and price[1] and begin > price[1]):
        return {"status": "priced", "price": price[0], "updated_at": price[1] and price[1].isoformat()}
    if definitive:
        return {"status": "not_sold"}
    if begin and now - begin <= RECENT_SHORTAGE:
        return {"status": "shortage", "since": begin.isoformat()}
    return {"status": "unknown"}


def prices(pdv: dict, now: datetime) -> tuple[dict[str, tuple[int, datetime | None]], int]:
    """Un prix par carburant, le plus récent, et le nombre de prix illisibles."""
    found, rejected = {}, 0
    for node in pdv["prix"]:
        fuel, value, updated = node.get("nom"), node.get("valeur") or "", price_time(node, now)
        if fuel not in FUELS:
            continue
        if not re.fullmatch(r"[0-9](\.[0-9]{1,3})?", value) or not float(value):
            rejected += 1
            continue
        units, _, decimals = value.partition(".")
        candidate = (int(units + decimals.ljust(3, "0")), updated)
        best = found.get(fuel)
        if not best or (updated and (not best[1] or updated > best[1])):
            found[fuel] = candidate
    return found, rejected


def build(snapshot: list[dict], daily: list[dict], now: datetime,
          minimum: tuple[int, int] = (MIN_STATIONS, MIN_PRICES)) -> tuple[list[dict], dict]:
    """Stations au format de l'API, et bilan. L'instantané fait foi ; le quotidien n'apporte que les fermetures."""
    closures = defaultdict(list)
    for pdv in daily:
        closures[pdv.get("id")] += pdv["fermeture"]
    stations, seen, rejected = [], set(), {"stations": 0, "prices": 0}
    for pdv in snapshot:
        identifier, postcode = pdv.get("id", ""), pdv.get("cp", "")
        if postcode.startswith("99"):  # station de test du producteur
            continue
        if not re.fullmatch("[0-9]{4,9}", identifier) or not re.fullmatch("[0-9]{5}", postcode) or identifier in seen:
            rejected["stations"] += 1
            continue
        seen.add(identifier)
        known, bad = prices(pdv, now)
        rejected["prices"] += bad
        lat, lon = position(pdv)
        stations.append({
            "id": identifier, "postcode": postcode, "city": clean(pdv["ville"]), "address": clean(pdv["adresse"]),
            "lat": lat, "lon": lon, "motorway": pdv.get("pop") == "A", "closure": closure(closures[identifier], now),
            "fuels": {fuel: fuel_state(known.get(fuel), [o for o in pdv["rupture"] if o.get("nom") == fuel], now)
                      for fuel in FUELS}})
    stations.sort(key=lambda station: int(station["id"]))

    priced = defaultdict(list)
    for station in stations:
        for fuel, state in station["fuels"].items():
            if state["status"] == "priced":
                priced[fuel].append(state)
    counts = {"stations": len(stations), "prices": sum(map(len, priced.values())), "rejected": rejected,
              "outliers": 0, "without_position": sum(station["lat"] is None for station in stations)}
    if counts["stations"] < minimum[0] or len(daily) < minimum[0] or counts["prices"] < minimum[1]:
        raise ValueError(f"fichier incomplet : {counts}, {len(daily)} stations dans le quotidien")
    if rejected["stations"] > MAX_REJECTED * len(stations) or rejected["prices"] > MAX_REJECTED * counts["prices"]:
        raise ValueError(f"trop de lignes illisibles : {rejected}")
    medians = {}
    for fuel in FUELS:
        ordered = sorted(state["price"] for state in priced[fuel])
        # Double de la médiane, entier même pour un nombre pair de prix.
        double = ordered[(len(ordered) - 1) // 2] + ordered[len(ordered) // 2] if ordered else 0
        if not 600 <= double <= 10_000:
            raise ValueError(f"{fuel} : médiane absente ou invraisemblable, unité changée ?")
        medians[fuel] = double / 2000
        for state in priced[fuel]:
            # Plus d'un tiers sous la médiane, ou plus de moitié au-dessus.
            state["outlier"] = 3 * state["price"] < double or 4 * state["price"] > 3 * double
            counts["outliers"] += state["outlier"]
            state["price"] /= 1000
    return stations, {"counts": counts, "medians": medians}


# ------------------------------------------------------------------ fichiers préparés
def department(station: dict) -> str:
    """Deux premiers chiffres du code postal ; la Corse est donc « 20 »."""
    return station["postcode"][:2]


def by_department(stations: list[dict]) -> dict[str, list[dict]]:
    """Stations de chaque département, plus celles situées à 10 km ou moins de l'une d'elles."""
    def cell(station: dict) -> tuple[int, int]:
        return int(station["lat"] // 0.1), int(station["lon"] // 0.15)  # plus de 10 km de côté jusqu'à 52° N

    grid, found = defaultdict(list), defaultdict(dict)
    for station in stations:
        found[department(station)][station["id"]] = station
        if station["lat"] is not None:
            grid[cell(station)].append(station)
    for station in stations:
        if station["lat"] is None:
            continue
        y, x = cell(station)
        for other in (s for dy in (-1, 0, 1) for dx in (-1, 0, 1) for s in grid.get((y + dy, x + dx), ())):
            home = found[department(station)]
            if other["id"] not in home and distance_km(station, other) <= RADIUS_KM:
                home[other["id"]] = other
    return {code: sorted(group.values(), key=lambda s: int(s["id"])) for code, group in sorted(found.items())}


def places(stations: list[dict]) -> list[dict]:
    """Couples code postal et commune. « VALENCE » et « Valence » ne font qu'un."""
    found = defaultdict(list)
    for station in stations:
        plain = unicodedata.normalize("NFKD", station["city"].lower()).encode("ascii", "ignore").decode()
        found[station["postcode"], re.sub(r"[^a-z0-9]+", " ", plain)].append(station["city"])
    return [{"postcode": postcode, "city": min(names, key=lambda n: (n.isupper(), n)), "department": postcode[:2],
             "stations": len(names)} for (postcode, _), names in sorted(found.items())]


def table(stations: list[dict]) -> str:
    """Une ligne par station et carburant. L'apostrophe empêche un tableur d'exécuter un texte de la source."""
    def safe(text: str) -> str:
        return "'" + text if text.startswith(("=", "+", "-", "@")) else text

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(["id", "postcode", "city", "address", "lat", "lon", "motorway", "closure_type", "closure_from",
                     "closure_until", "fuel", "status", "price_eur_per_litre", "updated_at", "outlier", "shortage_since"])
    for s in stations:
        closed = s["closure"] or {}
        for fuel, state in s["fuels"].items():
            writer.writerow([s["id"], s["postcode"], safe(s["city"]), safe(s["address"]), s["lat"], s["lon"],
                             str(s["motorway"]).lower(), closed.get("type"), closed.get("from"), closed.get("until"),
                             fuel, state["status"], f"{state['price']:.3f}" if "price" in state else None,
                             state.get("updated_at"), str(state["outlier"]).lower() if "outlier" in state else None,
                             state.get("since")])
    return buffer.getvalue()


def write(folder: Path, previous: Path, now: datetime, accepted: str | None = None) -> dict:
    sample = os.environ.get("SOURCE_URL") == "sample"
    minimum = (100, 400) if sample else (MIN_STATIONS, MIN_PRICES)
    archives, sources, checked_at = {}, {}, now.astimezone(UTC).isoformat(timespec="seconds")
    fine = {"checked_at": checked_at, "status": "ok", "problem": None}
    archives["instantane"], sources["instantane"] = fetch("instantane", previous)
    sources["instantane"] |= fine
    snapshot = parse(archives["instantane"])
    archives["quotidien"], sources["quotidien"], daily = read_daily(previous, minimum[0])
    if sources["quotidien"]["http"] != "repris":
        sources["quotidien"] |= fine
        if kept := refused("quotidien", sources["quotidien"], daily, previous, accepted, now):
            archives["quotidien"], sources["quotidien"] = kept
            daily = parse(kept[0])
    # D'abord les contrôles absolus : un instantané mauvais arrête l'import, il n'est pas seulement refusé.
    stations, summary = build(snapshot, daily, now, minimum)
    if kept := refused("instantane", sources["instantane"], snapshot, previous, accepted, now):
        archives["instantane"], sources["instantane"] = kept
        stations, summary = build(parse(kept[0]), daily, now, minimum)
    meta = {"file_time": published(sources["instantane"]), "closures_file_time": published(sources["quotidien"]),
            "checked_at": sources["instantane"]["checked_at"], "sample": sample, **summary, "sources": sources}

    def dump(path: str, value) -> None:
        (folder / path).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    (folder / "sources").mkdir()
    (folder / "departments").mkdir()
    for name, raw in archives.items():
        (folder / "sources" / f"{name}.zip").write_bytes(raw)
    for code, group in by_department(stations).items():
        dump(f"departments/{code}.json", {"department": code, "file_time": meta["file_time"], "stations": group})
        (folder / "departments" / f"{code}.csv").write_text(table(group), encoding="utf-8-sig", newline="")
    dump("places.json", places(stations))
    dump("meta.json", meta)
    return meta


# ------------------------------------------------------------------ publication
@contextmanager
def exclusive(data: Path) -> Iterator[None]:
    """Un seul import ou retour en arrière à la fois ; le suivant s'arrête aussitôt. Le fichier est dans le volume, donc commun à tous
    les conteneurs ; le verrou appartient au programme, et disparaît avec lui même s'il est tué."""
    with open(data / ".lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Un autre import ou retour en arrière est déjà en cours : rien n'a changé. À relancer quand il sera fini.") from None
        yield


def publish(data: Path, now: datetime, accepted: str | None = None) -> dict:
    """Commande lancée à la main : même bascule que run-jobs. Il prépare et publie ses dossiers .partial hors du verrou :
    ceux d'ici ont un autre nom, pour qu'aucun n'efface ceux de l'autre."""
    with exclusive(data):
        name = f"{datetime.now(UTC):%Y%m%dT%H%M%S%f}Z"
        for left in data.glob("*.local"):
            shutil.rmtree(left)
        partial = data / f"{name}.local"
        partial.mkdir()
        try:
            meta = write(partial, (data / "current").resolve(), now, accepted)
        except BaseException:
            shutil.rmtree(partial)
            raise
        os.sync()
        partial.rename(data / name)
        activate(data, name)
        for old in sorted(data.glob("[0-9]*Z"))[:-2]:
            shutil.rmtree(old)
    return meta


def activate(data: Path, name: str) -> None:
    """Remplace le lien current d'un seul coup."""
    following = data / ".next.local"  # run-jobs a le sien, .next
    following.unlink(missing_ok=True)
    following.symlink_to(name)
    following.replace(data / "current")


def restore(data: Path, name: str | None = None) -> str:
    """Remet en service un instantané gardé, si ses archives correspondent à leurs empreintes."""
    with exclusive(data):
        others = [folder.name for folder in sorted(data.glob("[0-9]*Z")) if folder != (data / "current").resolve()]
        name = name or (others[-1] if others else "")
        if name not in others:
            raise SystemExit(f"Aucun autre instantané de ce nom. Disponibles : {', '.join(others) or 'aucun'}")
        for feed, source in json.loads((data / name / "meta.json").read_text())["sources"].items():
            if digest((data / name / "sources" / f"{feed}.zip").read_bytes()) != source["sha256"]:
                raise SystemExit(f"{name} : archive {feed} altérée, rien n'a changé")
        activate(data, name)
    return name


def main() -> None:
    started, now = time.monotonic(), datetime.now(UTC)
    data = Path(os.environ.get("DATA_DIR", "/data"))
    if sys.argv[1:2] == ["--restore"]:
        print(f"{restore(data, *sys.argv[2:3])} : en service")
        return
    accepted = None
    if sys.argv[1:2] == ["--accept"]:
        if len(sys.argv) != 3 or sys.argv[2] not in FEEDS:
            raise SystemExit(f"Un seul fichier à la fois : --accept {' ou --accept '.join(FEEDS)}")
        accepted = sys.argv[2]
    target = os.environ.get("SNAPSHOT")
    if target:  # run-jobs fournit le dossier et bascule lui-même
        with exclusive(data):
            meta = write(Path(target), (data / "current").resolve(), now, accepted)
    else:
        meta = publish(data, now, accepted)
    print(json.dumps({"stations": meta["counts"]["stations"], "prices": meta["counts"]["prices"],
                      "rejected": meta["counts"]["rejected"], "outliers": meta["counts"]["outliers"],
                      "http": {name: source["http"] for name, source in meta["sources"].items()},
                      "status": {name: source["status"] for name, source in meta["sources"].items()},
                      "file_time": meta["file_time"], "seconds": round(time.monotonic() - started, 1),
                      "peak_mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024}))


if __name__ == "__main__":
    main()
