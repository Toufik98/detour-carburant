"""Extrait de référence, complété, servi par un faux producteur. Horloge : 31 décembre 2026, 11:40:36 à Paris."""
import re
import threading
import time
from contextlib import suppress
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import features, importer
from app.main import app

HERE = Path(__file__).parent
NOW = datetime(2026, 12, 31, 11, 40, 36, tzinfo=importer.PARIS)


def feed(name: str) -> bytes:
    """Extrait de référence et complément dans un seul fichier, encodé comme celui du producteur."""
    files = (HERE.parent / f"app/sample/{name}.xml", HERE / f"complement/{name}.xml")
    nodes = "".join(re.search("<pdv_liste>(.*)</pdv_liste>", file.read_text(), re.DOTALL)[1] for file in files)
    return f'<?xml version="1.0" encoding="ISO-8859-1"?>\n<pdv_liste>{nodes}</pdv_liste>'.encode("iso-8859-1")


class Producer:
    """Sert deux archives, répond 304 à leur ETag, et note chaque réponse."""

    def __init__(self):
        self.archives = {path: importer.pack(feed(name)) for name, path in importer.FEEDS.items()}
        self.failure, self.answers, producer = None, [], self
        # Par fichier : un code d'erreur, « coupé » sans réponse, ou « lent » au compte-gouttes.
        self.trouble, self.modified = {}, "Thu, 31 Dec 2026 10:40:36 GMT"

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                raw, trouble = producer.archives[self.path.strip("/")], producer.trouble.get(self.path.strip("/"))
                etag = f'"{importer.digest(raw)[:8]}"'
                if trouble == "coupé":
                    return
                if trouble == "lent":
                    return self.trickle()
                status = producer.failure or trouble or (304 if self.headers["If-None-Match"] == etag else 200)
                producer.answers.append(status)
                self.send_response(status)
                if status == 200:
                    self.send_header("ETag", etag)
                    self.send_header("Last-Modified", producer.modified)
                    self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                if status == 200:
                    self.wfile.write(raw)

            def trickle(self):
                self.send_response(200)
                self.end_headers()
                with suppress(OSError):
                    for _ in range(100):
                        self.wfile.write(b"x")
                        time.sleep(0.05)

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()


@pytest.fixture
def producer(monkeypatch):
    producer = Producer()
    monkeypatch.setenv("SOURCE_URL", producer.url)
    monkeypatch.setattr(importer, "MIN_STATIONS", 100)
    monkeypatch.setattr(importer, "MIN_PRICES", 400)
    yield producer
    producer.server.shutdown()
    producer.server.server_close()


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr(features, "now", lambda: NOW)
    return tmp_path


@pytest.fixture
def client(data, producer):
    """API après un premier import."""
    importer.publish(data, NOW)
    return TestClient(app)


@pytest.fixture
def station(client):
    def find(identifier: str, code: str) -> dict:
        found = client.get(f"/api/v1/departments/{code}/stations").json()["stations"]
        return next(s for s in found if s["id"] == identifier)
    return find
