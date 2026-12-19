#!/usr/bin/env python3
"""
Produktivitäts-Tagesplaner v18 – Lokaler Python-Starter (Stufe B)
-----------------------------------------------------------------
- Nur Python-Standardbibliothek (keine externen Pakete nötig).
- Kompatibel mit Python 3.7 bis 3.14+.
- Startet einen lokalen Webserver exklusiv auf 127.0.0.1:8765 (localhost).
- Speichert jeden Tagesplan atomar als UTF-8-JSON-Datei im Unterordner `plans/`.
- Erkennt auch manuell in `plans/` abgelegte .json-Dateien automatisch.
- Schaltet im Browser 1-Klick-Zwischenablage & Desktop-Benachrichtigungen frei.
"""

from __future__ import annotations

import json
import re
import socket
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

APP_VERSION = "18.0"
HOST = "127.0.0.1"
PORT = 8765
API_PLANS_PREFIX = "/api/plans/"
BASE_DIR = Path(__file__).resolve().parent
PLANS_DIR = BASE_DIR / "plans"
ACTIVE_FILE = PLANS_DIR / "_active.json"


def strip_prefix(text: str, prefix: str) -> str:
    """Entfernt ein Präfix (kompatibel auch unter Python 3.7/3.8 vor str.removeprefix)."""
    if text.startswith(prefix):
        return text[len(prefix):]
    return text


def sanitize_plan_id(raw_id: str) -> str:
    """Erlaubt nur sichere Dateinamen-Zeichen (Schutz vor Path Traversal)."""
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", raw_id.strip())
    return cleaned[:100]


def resolve_plan_path(plan_id: str) -> Path:
    """Löst den Pfad innerhalb von plans/ auf und prüft die Ordner-Grenze."""
    safe_id = sanitize_plan_id(plan_id)
    if not safe_id or safe_id.startswith("_"):
        raise ValueError("Ungültige Plan-ID.")
    target = (PLANS_DIR / f"{safe_id}.json").resolve()
    if target.parent != PLANS_DIR.resolve():
        raise ValueError("Ungültiger Speicherpfad.")
    return target


def atomic_write_json(path: Path, data: object) -> None:
    """
    Atomares Schreiben: erst in .tmp-Datei schreiben, dann per Path.replace umbenennen.
    Verhindert kaputte JSON-Dateien bei Sync-Diensten oder plötzlichem Abbruch.
    """
    PLANS_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    content = json.dumps(data, ensure_ascii=False, indent=2)
    tmp_path.write_text(content, encoding="utf-8")
    tmp_path.replace(path)


def read_active_id() -> str | None:
    if not ACTIVE_FILE.exists():
        return None
    try:
        data = json.loads(ACTIVE_FILE.read_text(encoding="utf-8-sig"))
        active = data.get("activeId")
        return str(active) if active else None
    except (OSError, json.JSONDecodeError, AttributeError):
        return None


def write_active_id(plan_id: str | None) -> None:
    atomic_write_json(ACTIVE_FILE, {"activeId": plan_id})


def list_all_plans() -> list[dict[str, object]]:
    """Listet alle .json-Pläne im Ordner plans/ (inkl. manuell abgelegter Dateien)."""
    PLANS_DIR.mkdir(parents=True, exist_ok=True)
    plans: list[dict[str, object]] = []
    for file_path in PLANS_DIR.glob("*.json"):
        if file_path.name.startswith("_"):
            continue
        plan_id = file_path.stem
        label = plan_id
        try:
            raw = json.loads(file_path.read_text(encoding="utf-8-sig"))
            if isinstance(raw, dict):
                label = str(raw.get("label") or raw.get("title") or plan_id)
        except (OSError, json.JSONDecodeError):
            label = f"{plan_id} (prüfen)"
        stat = file_path.stat()
        plans.append({
            "id": plan_id,
            "label": label,
            "updatedAt": int(stat.st_mtime * 1000),
        })
    plans.sort(key=lambda entry: int(entry["updatedAt"]), reverse=True)
    return plans


class PlanerRequestHandler(SimpleHTTPRequestHandler):
    """Liefert statische App-Dateien (HTML/CSS/JS) und die lokale REST-API (/api/*)."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, status: HTTPStatus, payload: object) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> object:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 5 * 1024 * 1024:
            raise ValueError("Leerer oder zu großer Request-Body.")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8-sig"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/favicon.ico":
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return

        if path == "/api/health":
            self._send_json(HTTPStatus.OK, {
                "ok": True,
                "version": APP_VERSION,
                "mode": "server",
                "plansDir": str(PLANS_DIR),
                "python": sys.version.split()[0],
            })
            return

        if path == "/api/plans":
            self._send_json(HTTPStatus.OK, {
                "activeId": read_active_id(),
                "plans": list_all_plans(),
            })
            return

        if path.startswith(API_PLANS_PREFIX):
            raw_id = unquote(strip_prefix(path, API_PLANS_PREFIX))
            try:
                target = resolve_plan_path(raw_id)
            except ValueError as err:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
                return
            if not target.exists():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Plan nicht gefunden."})
                return
            try:
                data = json.loads(target.read_text(encoding="utf-8-sig"))
                self._send_json(HTTPStatus.OK, data)
            except (OSError, json.JSONDecodeError) as err:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})
            return

        super().do_GET()

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if not path.startswith(API_PLANS_PREFIX):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unbekannter Endpunkt."})
            return

        raw_id = unquote(strip_prefix(path, API_PLANS_PREFIX))
        try:
            target = resolve_plan_path(raw_id)
            payload = self._read_json_body()
            if not isinstance(payload, dict):
                raise ValueError("Plan muss ein JSON-Objekt sein.")
            atomic_write_json(target, payload)
            write_active_id(target.stem)
            self._send_json(HTTPStatus.OK, {
                "ok": True,
                "id": target.stem,
                "plans": list_all_plans(),
            })
        except (ValueError, json.JSONDecodeError) as err:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
        except OSError as err:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/active":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unbekannter Endpunkt."})
            return
        try:
            payload = self._read_json_body()
            if not isinstance(payload, dict):
                raise ValueError("Ungültige Nutzdaten.")
            active_id = sanitize_plan_id(str(payload.get("activeId", "")))
            write_active_id(active_id or None)
            self._send_json(HTTPStatus.OK, {"ok": True, "activeId": active_id or None})
        except (ValueError, json.JSONDecodeError) as err:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith(API_PLANS_PREFIX):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unbekannter Endpunkt."})
            return
        raw_id = unquote(strip_prefix(parsed.path, API_PLANS_PREFIX))
        try:
            target = resolve_plan_path(raw_id)
        except ValueError as err:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
            return
        if target.exists():
            target.unlink()
        remaining = list_all_plans()
        if read_active_id() == target.stem:
            write_active_id(str(remaining[0]["id"]) if remaining else None)
        self._send_json(HTTPStatus.OK, {"ok": True, "plans": remaining})


def is_port_in_use(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((host, port)) == 0


def main() -> None:
    url = f"http://localhost:{PORT}"
    PLANS_DIR.mkdir(parents=True, exist_ok=True)

    if is_port_in_use(HOST, PORT):
        print(f"Tagesplaner läuft bereits auf {url} – öffne Browser-Tab ...")
        webbrowser.open(url)
        return

    server = ThreadingHTTPServer((HOST, PORT), PlanerRequestHandler)
    py_ver = sys.version.split()[0]
    print("============================================================")
    print(f" Produktivitäts-Tagesplaner v{APP_VERSION} läuft auf: {url}")
    print(f" Aktive Python-Version:                   Python {py_ver}")
    print(f" Pläne werden gespeichert in:             {PLANS_DIR}")
    print(" Beenden mit Strg + C (Fenster offen lassen während Nutzung)")
    print("============================================================")

    threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nTagesplaner wird sauber beendet ...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
