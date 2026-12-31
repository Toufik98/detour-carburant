"""Import : règles D5 à D10, archive hostile, pannes, répétition, bascule et retour en arrière."""
import io
import json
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
