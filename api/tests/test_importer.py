"""Import : règles D5 à D10, archive hostile, pannes, répétition, bascule et retour en arrière."""
import io
import json
import time
import zipfile
from datetime import timedelta
from pathlib import Path

import pytest
from conftest import NOW, feed

from app import importer

REFERENCE = json.loads(Path(__file__).with_name("reference").joinpath("attendus.json").read_text())


def content(folder: Path) -> dict[str, bytes]:
    return {str(file.relative_to(folder)): file.read_bytes() for file in folder.rglob("*")
            if file.is_file() and file.name != "meta.json"}


def test_reference_counts():
    """Les mêmes comptes et médianes que l'exploration, obtenus par un autre programme."""
    snapshot, daily = (importer.parse(importer.pack(
        (Path(importer.__file__).parent / f"sample/{name}.xml").read_bytes())) for name in importer.FEEDS)
    stations, summary = importer.build(snapshot, daily, NOW, (100, 400))
    expected = REFERENCE["comptes"]["instantane"]
    assert (len(stations), summary["counts"]["prices"]) == (expected["stations"], expected["noeuds_prix"])
    assert summary["medians"] == {row["carburant"]: row["mediane"] for row in REFERENCE["prix_instantane"]}


def test_shared_cases_match_the_api(station):
    """Les stations du fichier de cas commun sont exactement celles que sert l'API."""
    cases = json.loads(Path(__file__).with_name("detour_cases.json").read_text())
    for expected in cases["stations"]:
        assert station(expected["id"], expected["postcode"][:2]) == expected


def test_old_and_unusual_prices(station):
    """D5, D6 : signalés, jamais corrigés ni masqués."""
    assert station("26300008", "26")["fuels"]["Gazole"] == {
        "status": "priced", "price": 2.234, "updated_at": "2026-11-24T14:25:01+01:00", "outlier": False}
    assert station("75007003", "75")["fuels"]["Gazole"]["price"] == 2.9
    assert station("75007003", "75")["fuels"]["Gazole"]["outlier"] is True
    assert station("65110003", "65")["fuels"]["E85"]["outlier"] is True


def test_closures(station):
    """D7, D8."""
    assert station("11100017", "11")["closure"]["until"] == "2027-01-01T00:00:00+01:00"
    assert station("18350003", "18")["closure"]["until"] == "2027-01-04T00:00:00+01:00"
    assert station("33240014", "33")["closure"] is not None
    reopened = station("6670007", "06")
    assert reopened["closure"] is None and reopened["fuels"]["Gazole"]["price"] == 1.938


@pytest.mark.parametrize(("begin", "end", "closed"), [
    (NOW + timedelta(days=1), "", False), (NOW - timedelta(days=1), "", True), (NOW, NOW, False),
    (NOW, NOW + timedelta(seconds=1), True)])
def test_closure_dates(begin, end, closed):
    def text(value):
        return value and value.replace(tzinfo=None).isoformat()
    assert bool(importer.closure([{"type": "T", "debut": text(begin), "fin": text(end)}], NOW)) is closed


def test_shortages(station):
    """D9."""
    fuels = station("10270009", "10")["fuels"]
    assert fuels["SP95"] == {"status": "shortage", "since": "2026-12-31T08:14:20+01:00"}
    assert fuels["GPLc"] == {"status": "not_sold"}
    assert station("26000018", "26")["fuels"]["Gazole"] == {"status": "unknown"}
    assert station("69380009", "69")["fuels"]["E85"] == {"status": "unknown"}  # rupture datée de l'an 216
    assert station("81600004", "81")["fuels"]["E85"]["status"] == "priced"  # prix déclaré après la rupture


def test_intruder_and_duplicates(client, data):
    """D10."""
    assert not [path for path, raw in content(data / "current").items() if b"99999001" in raw and "sources" not in path]
    duplicated = [pdv for pdv in importer.parse(daily_archive(data)) if pdv["id"] == "95470008"]
    assert len(duplicated) == 1 and len(duplicated[0]["prix"]) > 5
    known, _ = importer.prices(duplicated[0], NOW)
    assert len(known) == len({node["nom"] for node in duplicated[0]["prix"]})


def daily_archive(data: Path) -> bytes:
    return (data / "current/sources/quotidien.zip").read_bytes()


def test_twice_without_change(client, data, producer):
    first, before = (data / "current").resolve(), content(data / "current")
    meta = importer.publish(data, NOW + timedelta(hours=1))
    assert producer.answers == [200, 200, 304, 304]
    assert (data / "current").resolve() != first and content(data / "current") == before
    assert meta["checked_at"] == "2026-12-31T11:40:36+00:00" and meta["file_time"] == "2026-12-31T11:40:36+01:00"
    importer.publish(data, NOW)
    assert len(list(data.glob("[0-9]*Z"))) == 2 and not list(data.glob("*.partial"))


def test_damaged_archive_is_downloaded_again(client, data, producer):
    (data / "current/sources/quotidien.zip").write_bytes(b"")
    importer.publish(data, NOW)
    assert producer.answers == [200, 200, 304, 200]


def archive(xml: bytes = b"<pdv_liste/>", **names: bytes) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as file:
        file.writestr("a.xml", xml)
        for name, raw in names.items():
            file.writestr(name, raw)
    return buffer.getvalue()


BOMB = b"""<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]><pdv_liste><pdv id="1">&b;</pdv></pdv_liste>"""
EXTERNAL = b"""<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/hostname">]><pdv_liste>&a;</pdv_liste>"""
FEED = feed("instantane")


@pytest.mark.parametrize("raw", [
    b"", b"<html>maintenance</html>", archive(), archive(BOMB), archive(EXTERNAL), archive(b'<!DOCTYPE x SYSTEM "http://x/">' + FEED),
    archive(FEED, b=b""), archive(FEED[:-1000]), archive(FEED)[:-2000], archive(FEED.replace(b"<prix ", b"<tarif ")),
    archive(FEED.replace(b'valeur="1.', b'valeur="1,')), archive(FEED.replace(b'valeur="1.', b'valeur="1')),
    archive(FEED.replace(b'cp="26', b'cp="')), archive(b" " * (importer.MAX_XML + 1))],
    ids=["vide", "html", "sans station", "entités", "entité externe", "dtd externe", "deux fichiers", "xml tronqué", "zip tronqué",
         "sans prix", "virgules", "autre unité", "codes postaux", "trop grande"])
def test_bad_source_keeps_the_snapshot(raw, client, data, producer):
    before, files = (data / "current").resolve(), content(data / "current")
    producer.archives["instantane_ruptures"] = raw
    with pytest.raises((ValueError, zipfile.BadZipFile, importer.expat.ExpatError)):
        importer.publish(data, NOW)
    assert (data / "current").resolve() == before and content(before) == files
    assert not list(data.glob("*.partial"))
    assert client.get("/api/v1/departments/26/stations").status_code == 200


HTML = b"<!DOCTYPE html><html><body>Service momentan\xc3\xa9ment indisponible</body></html>" * 60
DAILY = feed("quotidien")
BAD_DAILY = {"html": HTML, "vide": b"", "sans station": archive(), "entités": archive(BOMB), "deux fichiers": archive(DAILY, b=b""),
             "xml tronqué": archive(DAILY[:-1000]), "zip tronqué": archive(DAILY)[:-2000],
             "incomplet": archive(b"<pdv_liste>" + b'<pdv id="1000001" cp="01000"/>' * 99 + b"</pdv_liste>"),
             "404": 404, "500": 500, "503": 503, "coupé": "coupé"}


def break_daily(producer, bad) -> None:
    """Une archive mauvaise répond 200, avec son propre ETag, comme la page HTML du 1er janvier 2027."""
    if isinstance(bad, bytes):
        producer.archives["jour"] = bad
    else:
        producer.trouble["jour"] = bad


def new_prices(producer, before: bytes = b'valeur="1.938"', after: bytes = b'valeur="1.937"') -> None:
    """L'instantané suivant du producteur, une heure plus tard, avec un prix changé."""
    assert before in FEED
    producer.archives["instantane_ruptures"] = importer.pack(FEED.replace(before, after))
    producer.modified = "Thu, 31 Dec 2026 11:40:36 GMT"


@pytest.mark.parametrize("bad", BAD_DAILY.values(), ids=BAD_DAILY)
def test_bad_daily_file_does_not_hold_prices_back(bad, client, data, producer, station, capsys):
    """Le quotidien n'apporte que les fermetures : celui en service est repris, avec son ETag et sa date."""
    good, kept = json.loads((data / "current/meta.json").read_text()), daily_archive(data)
    closed = station("18350003", "18")["closure"]
    break_daily(producer, bad)
    new_prices(producer)
    capsys.readouterr()
    for _ in range(3):  # deux instantanés gardés : le bon fichier doit passer de l'un à l'autre
        meta = importer.publish(data, NOW + timedelta(hours=1))
        assert (meta["file_time"], meta["closures_file_time"]) == ("2026-12-31T12:40:36+01:00", "2026-12-31T11:40:36+01:00")
        assert meta["sources"]["quotidien"] == good["sources"]["quotidien"] | {"http": "repris"} and daily_archive(data) == kept
        journal = capsys.readouterr().err.splitlines()
        assert len(journal) == 1 and journal[0].startswith("quotidien du producteur inutilisable (")
        assert "fermetures du fichier du 2026-12-31T11:40:36+01:00" in journal[0]
    assert station("6670007", "06")["fuels"]["Gazole"]["price"] == 1.937 and station("18350003", "18")["closure"] == closed
    answer = client.get("/api/v1/meta").json()
    assert (answer["file_time"], answer["closures_file_time"], answer["stale"]) == (meta["file_time"], meta["closures_file_time"], False)


def test_daily_file_is_asked_again(client, data, producer, station, capsys):
    """Après la panne : 304 si le bon fichier est revenu, 200 s'il y en a un neuf. L'ETag de la page HTML n'est jamais gardé."""
    good = producer.archives["jour"]
    producer.archives["jour"] = HTML
    importer.publish(data, NOW)
    importer.publish(data, NOW)
    producer.archives["jour"] = good
    assert importer.publish(data, NOW)["sources"]["quotidien"]["http"] == 304
    assert producer.answers[1::2] == [200, 200, 200, 304]
    producer.archives["jour"] = HTML
    importer.publish(data, NOW)
    producer.archives["jour"] = importer.pack(DAILY.replace(b'fin="2027-01-04', b'fin="2027-01-09'))
    producer.modified = "Fri, 01 Jan 2027 04:00:00 GMT"
    capsys.readouterr()
    meta = importer.publish(data, NOW)
    assert meta["sources"]["quotidien"]["http"] == 200 and meta["closures_file_time"] == "2027-01-01T05:00:00+01:00"
    assert station("18350003", "18")["closure"]["until"] == "2027-01-09T00:00:00+01:00" and not capsys.readouterr().err


def test_closures_of_a_kept_file_still_end(client, data, producer, station):
    """Un fichier repris est relu à l'heure du moment : une fermeture finie ne reste pas affichée."""
    assert station("11100017", "11")["closure"]
    producer.archives["jour"] = HTML
    importer.publish(data, NOW + timedelta(days=2))
    assert station("11100017", "11")["closure"] is None and station("18350003", "18")["closure"]


def test_slow_daily_file_is_dropped_in_time(client, data, producer, monkeypatch):
    """Un envoi au compte-gouttes ne retient pas les prix jusqu'à l'arrêt de la tâche."""
    monkeypatch.setattr(importer, "MAX_SECONDS", 1)
    producer.trouble["jour"] = "lent"
    started = time.monotonic()
    assert importer.publish(data, NOW)["sources"]["quotidien"]["http"] == "repris"
    assert time.monotonic() - started < 4


@pytest.mark.parametrize("bad", [HTML, 503, "coupé"], ids=["html", "503", "coupé"])
def test_bad_daily_file_without_a_good_one_stops_the_import(bad, data, producer, monkeypatch):
    """Premier import, copie abîmée ou extrait de l'image : rien à reprendre, donc échec et rien de publié."""
    errors = (OSError, zipfile.BadZipFile)
    break_daily(producer, bad)
    with pytest.raises(errors):
        importer.publish(data, NOW)
    assert not list(data.glob("[0-9]*"))
    with monkeypatch.context() as patch:
        patch.setenv("SOURCE_URL", "sample")
        importer.publish(data, NOW)
    with pytest.raises(errors):
        importer.publish(data, NOW)
    producer.trouble.clear()
    producer.archives["jour"] = importer.pack(DAILY)
    importer.publish(data, NOW)
    (data / "current/sources/quotidien.zip").write_bytes(HTML)
    before = (data / "current").resolve()
    break_daily(producer, bad)
    with pytest.raises(errors):
        importer.publish(data, NOW)
    assert (data / "current").resolve() == before and not list(data.glob("*.partial"))


@pytest.mark.parametrize("daily", [None, HTML], ids=["quotidien bon", "quotidien mauvais"])
def test_bad_live_file_always_stops_the_import(daily, client, data, producer):
    before = (data / "current").resolve()
    producer.archives["instantane_ruptures"] = HTML
    producer.archives["jour"] = daily or producer.archives["jour"]
    with pytest.raises(zipfile.BadZipFile):
        importer.publish(data, NOW)
    assert (data / "current").resolve() == before


@pytest.mark.parametrize("failure", [403, 404, 500, 503])
def test_outage_keeps_the_snapshot(failure, client, data, producer):
    before = (data / "current").resolve()
    producer.failure = failure
    with pytest.raises(OSError):
        importer.publish(data, NOW)
    producer.server.shutdown()
    producer.server.server_close()
    with pytest.raises(OSError):
        importer.publish(data, NOW)
    assert (data / "current").resolve() == before


def test_oversized_download(client, data, producer, monkeypatch):
    monkeypatch.setattr(importer, "MAX_ARCHIVE", 1000)
    producer.archives["instantane_ruptures"] += b"x"
    with pytest.raises(ValueError, match="trop gros"):
        importer.publish(data, NOW)


def test_server_mode_writes_only_in_its_folder(client, data, producer, monkeypatch):
    """Sur le serveur, run-jobs fournit un dossier vide et bascule lui-même."""
    before = (data / "current").resolve()
    target = data / "20270101T000000Z.partial"
    target.mkdir()
    monkeypatch.setenv("SNAPSHOT", str(target))
    monkeypatch.setattr("sys.argv", ["importer"])
    importer.main()
    assert (data / "current").resolve() == before
    assert {file.name for file in target.iterdir()} == {"departments", "meta.json", "places.json", "sources"}


def test_restore(client, data):
    first = (data / "current").resolve().name
    importer.publish(data, NOW)
    second = (data / "current").resolve().name
    assert importer.restore(data) == first and client.get("/health").json()["data"]["snapshot"] == first
    (data / second / "sources/instantane.zip").write_bytes(b"x")
    for name in (second, "20200101T000000Z", "../ailleurs"):
        with pytest.raises(SystemExit):
            importer.restore(data, name)
    assert (data / "current").resolve().name == first


def test_neighbours():
    """Un département contient ses voisines à 10 km, et rien au-delà."""
    def at(identifier, postcode, lat):
        return {"id": identifier, "postcode": postcode, "lat": lat, "lon": 4.8}
    near, far, lost = at("7000001", "07000", 44.98), at("7000002", "07000", 45.02), at("7000003", "07000", None)
    groups = importer.by_department([at("26000001", "26000", 44.9), near, far, lost])
    assert [s["id"] for s in groups["26"]] == ["7000001", "26000001"]
    assert [s["id"] for s in groups["07"]] == ["7000001", "7000002", "7000003", "26000001"]


def test_text_and_dates():
    assert importer.clean("  a\x00\n b\u202e ") == "a b"
    assert [importer.moment(text) for text in ("", None, "0216-03-02 00:00:00", "1970-01-01 00:59:59", "2026-13-01")] == [None] * 5
    assert importer.moment("2026-07-01 08:00:00").isoformat() == "2026-07-01T08:00:00+02:00"
    dangerous = {"id": "1", "postcode": "01000", "city": "=1+1", "address": "-", "lat": None, "lon": None,
                 "motorway": False, "closure": None, "fuels": {"Gazole": {"status": "unknown"}}}
    assert ",'=1+1,'-," in importer.table([dangerous])
