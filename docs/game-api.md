# Game API

The games ping this API when they're installed and every time they start. It tells them the
newest version, and it's where we collect the little we know about who plays. The server is in
`src/api/` and its tests are in `tests/api/`.

Only one game uses it so far: Somewhere Valley (`somewhere-valley`).

## Endpoints

Base URL: `https://oblongelement.com/api/games/<game>/v1/`

| Method and path | When the game calls it |
| --- | --- |
| `POST /api/games/<game>/v1/install` | Once, on the first start after it's installed. |
| `POST /api/games/<game>/v1/update` | On every start, the first one included. |

Both take the same request body and send the same reply. The game sends both with a 10 second
timeout and plays on without an answer if the server is down.

### Request

`Content-Type: application/json`, at most 4 KB.

```json
{
  "install_id": "0b6f3c3e-5d1a-4bd8-9a55-2f0f2c1e6a77",
  "version": "0.0.10-beta",
  "build": "release",
  "platform": "android",
  "package": "apk",
  "os_version": "Android 17",
  "device": "Google Pixel 10",
  "locale": "en_US"
}
```

| Field | Meaning |
| --- | --- |
| `install_id` | A random UUID made on the first start and kept with the game's saves. It isn't tied to the player or the device, and a reinstall makes a new one. |
| `version` | The game's version, as in its release tag without the `v`. |
| `build` | `release` for a published build, `dev` for a run from the source tree, `test` for an automated test run. Stats should usually count `release` only. |
| `platform` | `android` or `linux`. |
| `package` | How it was installed: `apk`, `appimage`, `deb`, `tarball`, or `source` for a run from the source tree. |
| `os_version` | What the OS says its name and version are. |
| `device` | The phone's maker and model. Empty on Linux. |
| `locale` | The system language, such as `en_US`. |

A field the server doesn't know is ignored, so the game can send more later without breaking an
older server. A missing field is treated as empty.

### Reply

`200` with `Content-Type: application/json`:

```json
{
  "latest": {
    "version": "0.0.10-beta",
    "notes": "What's new, as plain text.",
    "files": {
      "apk":      {"url": "https://github.com/.../somewhere-valley-v0.0.10-beta-android.apk", "sha256": "…", "size": 111054895},
      "appimage": {"url": "…", "sha256": "…", "size": 0},
      "deb":      {"url": "…", "sha256": "…", "size": 0},
      "tarball":  {"url": "…", "sha256": "…", "size": 0}
    }
  }
}
```

`latest` is `null` when the server doesn't know the newest version, for example when GitHub can't
be reached. The game then shows no update.

The game offers an update when `latest.version` is newer than its own and `files` has its
`package`. It downloads `url` and won't use the file unless its SHA-256 matches `sha256`.

Errors: `400` for a body that isn't a JSON object or is too big, `404` for any other path or game,
`405` for anything but POST. The game treats every error like no answer.

## Where the newest version comes from

Each release is published to the public repo
[somewhere-valley-releases](https://github.com/curtiszimmerman/somewhere-valley-releases) with a
`latest.json` beside the builds, holding exactly the `latest` object above.
`scripts/publish_release.sh` in the game's repo writes it. GitHub always serves the newest
release's copy at

    https://github.com/curtiszimmerman/somewhere-valley-releases/releases/latest/download/latest.json

and the server fetches it from there, keeping it for five minutes. Publishing a release is all it
takes to update the server.

### Refreshing it right away

To skip the five minute wait after publishing, the release script can ask the server to fetch
`latest.json` now:

    curl -X POST -H "Authorization: Bearer $API_REFRESH_TOKEN" \
        https://oblongelement.com/api/games/somewhere-valley/v1/refresh

The server reads the token from its `API_REFRESH_TOKEN` environment variable, which docker compose
takes from `.env`. Without it, the endpoint doesn't exist and answers `404`.

| Status | Meaning |
| --- | --- |
| `200` | Fetched. The reply is `{"latest": …}`, just like a ping's, so the script can check the version. |
| `401` | The token is missing or wrong. Nothing was fetched. |
| `502` | GitHub couldn't be reached or didn't have a valid `latest.json`. The reply's `error` says why. The server keeps telling the games about the version it had before. |

A refresh isn't written to the pings file.

## Download links

The site's download buttons can't link straight to a build, because build files are named by
version. Instead they link to

    GET /api/games/<game>/v1/download/<package>

which redirects (`302`) to `latest.files.<package>.url` from the cached `latest.json`, so a
refresh moves the buttons to a new release too. `<package>` is `apk`, `appimage`, `deb` or
`tarball`. It answers `404` when there's no release yet, when `latest.json` doesn't list that
package, or when its URL isn't `https`. Downloads aren't written to the pings file.

## Where pings are kept

Every ping the server accepts is appended to `data/pings.jsonl` as one line of JSON:

```json
{"time":"2026-11-28T14:03:12.481Z","ip":"203.0.113.9","user_agent":"…","method":"POST","path":"/api/games/somewhere-valley/v1/install","game":"somewhere-valley","ping":"install","body":{"install_id":"…","version":"0.0.10-beta"}}
```

`body` is exactly what the game sent, unknown fields included, squeezed onto the one line. `time`
is UTC. `ip` is the last entry of the `X-Forwarded-For` header, which is the one Caddy adds, or the
connection's address when there's no header.

A refused request isn't written. If the server can't write a ping, it answers `500`, so the game
sends its install ping again on its next start.

In Docker, `./data` on the host is mounted at `/data` in the container, which runs as the user
who owns `./data`. That's 1000:1000 unless `DATA_UID` and `DATA_GID` are set in `.env`.

## Running it

    go run ./src/api/cmd/oblongelement-api --pings data/pings.jsonl
    go test ./...

It uses only the Go standard library. `--latest FILE` reads the newest version from a local file
instead of GitHub, which is handy for testing an update against a build on this machine.

In Docker, `docker compose -f docker-compose.dev.yml up -d --build` serves the site on
`127.0.0.1:8080` and the API on `127.0.0.1:8090`. The site's nginx also forwards `/api/` to the API
(`config/nginx-dev-api.conf`), so links like the download buttons work on 8080 the way they do in
production. In production, Caddy sends `/api/*` to the API
and everything else to the site (`config/Caddyfile`).
