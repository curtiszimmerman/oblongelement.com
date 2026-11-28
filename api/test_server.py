"""Tests for the reference game API handler. Run: python3 -m unittest api/test_server.py"""
import json
import pathlib
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import server  # noqa: E402

LATEST = {"version": "0.0.10-beta", "notes": "New things.", "files": {"apk": {"url": "https://example.invalid/a.apk", "sha256": "ab", "size": 3}}}


class GameApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.latest_file = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump(LATEST, cls.latest_file)
        cls.latest_file.close()
        server.local_latest = cls.latest_file.name
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.recorded = []
        server.record = lambda game, ping, fields: cls.recorded.append((game, ping, fields))

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        pathlib.Path(cls.latest_file.name).unlink()

    def post(self, path, body):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        request = urllib.request.Request(self.base + path, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def test_both_pings_answer_with_the_latest_version(self):
        for ping in ("install", "update"):
            status, reply = self.post(f"/api/games/sun-still-rises/v1/{ping}", {"version": "0.0.9-beta"})
            self.assertEqual(status, 200)
            self.assertEqual(reply, {"latest": LATEST})

    def test_a_ping_is_recorded_with_every_field_as_a_string(self):
        self.recorded.clear()
        self.post("/api/games/sun-still-rises/v1/install", {"install_id": "x", "build": "dev", "surprise": 1})
        game, ping, fields = self.recorded[0]
        self.assertEqual((game, ping), ("sun-still-rises", "install"))
        self.assertEqual(set(fields), set(server.FIELDS))
        self.assertEqual((fields["install_id"], fields["build"], fields["device"]), ("x", "dev", ""))

    def test_bad_requests_are_refused(self):
        self.assertEqual(self.post("/api/games/other-game/v1/update", {})[0], 404)
        self.assertEqual(self.post("/api/games/sun-still-rises/v1/delete", {})[0], 404)
        self.assertEqual(self.post("/api/games/sun-still-rises/v1/update", b"[1, 2]")[0], 400)
        self.assertEqual(self.post("/api/games/sun-still-rises/v1/update", b"not json")[0], 400)
        self.assertEqual(self.post("/api/games/sun-still-rises/v1/update", {"x": "y" * 5000})[0], 400)
        with self.assertRaises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(self.base + "/api/games/sun-still-rises/v1/update")
        caught.exception.close()
        self.assertEqual(caught.exception.code, 405)


if __name__ == "__main__":
    unittest.main()
