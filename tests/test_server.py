"""Automatisierte Integrationstests für start_planer.py (nur Standardbibliothek)."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

# Projekt-Wurzelverzeichnis zum Suchpfad hinzufügen
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import start_planer  # noqa: E402


class TestPlanerServer(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_plans_dir = start_planer.PLANS_DIR
        self._orig_active_file = start_planer.ACTIVE_FILE

        start_planer.PLANS_DIR = Path(self._tmp.name) / "plans"
        start_planer.ACTIVE_FILE = start_planer.PLANS_DIR / "_active.json"

        self.server = start_planer.ThreadingHTTPServer(
            ("127.0.0.1", 0), start_planer.PlanerRequestHandler
        )
        port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        start_planer.PLANS_DIR = self._orig_plans_dir
        start_planer.ACTIVE_FILE = self._orig_active_file
        self._tmp.cleanup()

    def test_health_and_static_assets(self) -> None:
        with urllib.request.urlopen(f"{self.base_url}/api/health") as resp:
            self.assertEqual(resp.status, 200)
            payload = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["version"], start_planer.APP_VERSION)

        for asset in (
            "/index.html",
            "/styles.css",
            "/js/storage.js",
            "/js/audio.js",
            "/js/contextmenu.js",
            "/js/app.js",
        ):
            with urllib.request.urlopen(f"{self.base_url}{asset}") as resp:
                self.assertEqual(resp.status, 200)
                self.assertGreater(len(resp.read()), 500)

        with urllib.request.urlopen(f"{self.base_url}/favicon.ico") as resp:
            self.assertEqual(resp.status, 204)

    def test_put_get_list_delete_plan(self) -> None:
        plan_id = "2026-12-19_1200"
        sample = {
            "planId": plan_id,
            "label": "19.12.2026 – Spanisch & Tigrinya",
            "startTime": "12:00",
            "items": [
                {"type": "task", "name": "Spanisch", "dur": 60, "note": "Morgens"},
                {"type": "buffer", "name": "Puffer", "dur": 5, "note": ""},
                {"type": "task", "name": "Tigrinya", "dur": 30, "note": "Abends"},
            ],
            "mustDo": ["Auf GitHub pushen"],
        }

        req_put = urllib.request.Request(
            f"{self.base_url}/api/plans/{plan_id}",
            data=json.dumps(sample).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="PUT",
        )
        with urllib.request.urlopen(req_put) as resp:
            self.assertEqual(resp.status, 200)
            body = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(body["ok"])

        with urllib.request.urlopen(f"{self.base_url}/api/plans/{plan_id}") as resp:
            loaded = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(loaded["label"], sample["label"])
            self.assertEqual(len(loaded["items"]), 3)

        req_del = urllib.request.Request(
            f"{self.base_url}/api/plans/{plan_id}", method="DELETE"
        )
        with urllib.request.urlopen(req_del) as resp:
            deleted = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(deleted["ok"])
            self.assertFalse((start_planer.PLANS_DIR / f"{plan_id}.json").exists())

    def test_utf8_bom_manual_file_and_path_traversal_guard(self) -> None:
        start_planer.PLANS_DIR.mkdir(parents=True, exist_ok=True)
        bom_file = start_planer.PLANS_DIR / "manuell_bom.json"
        bom_file.write_text(
            "\ufeff" + json.dumps({"label": "BOM Test", "items": [{"name": "A", "dur": 10}]}),
            encoding="utf-8",
        )
        with urllib.request.urlopen(f"{self.base_url}/api/plans/manuell_bom") as resp:
            data = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(data["label"], "BOM Test")

        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(f"{self.base_url}/api/plans/..%2F..%2Fsecret")
        self.assertIn(ctx.exception.code, (400, 404))


if __name__ == "__main__":
    unittest.main()
