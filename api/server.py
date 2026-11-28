#!/usr/bin/env python3
"""Reference handler for the game API described in api/API.md.

It answers the games' install and update pings with the newest version of the game and stores
nothing. To keep the pings, fill in record(). Uses only the Python standard library.

Run it:
    python3 api/server.py --port 8090
    python3 api/server.py --latest /path/to/latest.json   # answer from a local file instead of GitHub
"""
import argparse
import json
import sys
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Each game's latest.json, which GitHub serves from the newest release of its releases repo.
GAMES = {
    "sun-still-rises": "https://github.com/curtiszimmerman/sun-still-rises-releases/releases/latest/download/latest.json",
}
PINGS = ("install", "update")
FIELDS = ("install_id", "version", "build", "platform", "package", "os_version", "device", "locale")
MAX_BODY = 4096
# How long a fetched latest.json is kept before asking GitHub again.
LATEST_SECONDS = 300
FETCH_TIMEOUT = 10

local_latest = None
cache = {}


def latest(game):
    """The newest version of the game as the reply's "latest" object, or None if it can't be had."""
    if local_latest:
        return json.loads(open(local_latest).read())
    fetched_at, value = cache.get(game, (0.0, None))
    if time.monotonic() - fetched_at < LATEST_SECONDS:
        return value
    try:
        with urllib.request.urlopen(GAMES[game], timeout=FETCH_TIMEOUT) as response:
            value = json.loads(response.read())
    except Exception as error:  # GitHub down, no release yet, or a bad file: answer without it
        print(f"Couldn't fetch {game}'s latest.json: {error}", file=sys.stderr)
        value = None
    cache[game] = (time.monotonic(), value)
    return value


def record(game, ping, fields):
    """Where a ping would be stored. ping is "install" or "update"; fields holds every FIELDS key,
    as a string, empty when the game didn't send it."""


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        parts = self.path.strip("/").split("/")
        if len(parts) != 5 or parts[:2] != ["api", "games"] or parts[2] not in GAMES or parts[3] != "v1" or parts[4] not in PINGS:
            return self.reply(404, {"error": "not found"})
        game, ping = parts[2], parts[4]
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.reply(400, {"error": "the body must be a JSON object of at most %d bytes" % MAX_BODY})
        try:
            body = json.loads(self.rfile.read(length))
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return self.reply(400, {"error": "the body must be a JSON object"})
        record(game, ping, {field: str(body.get(field, "")) for field in FIELDS})
        self.reply(200, {"latest": latest(game)})

    def do_GET(self):
        self.reply(405, {"error": "use POST"})

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    global local_latest
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8090, help="port to listen on (default: %(default)s)")
    parser.add_argument("--host", default="127.0.0.1", help="address to listen on (default: %(default)s)")
    parser.add_argument("--latest", metavar="FILE", help="answer with this latest.json instead of fetching it from GitHub")
    args = parser.parse_args()
    local_latest = args.latest
    print(f"Game API on http://{args.host}:{args.port}/api/games/<game>/v1/{{install,update}}")
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
