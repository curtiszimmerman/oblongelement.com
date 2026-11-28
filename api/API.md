# Game API

The games ping this API when they're installed and every time they start. It tells them the
newest version, and it's where we'd collect the little we know about who plays. `server.py` is a
reference handler: it answers every request correctly and stores nothing. Storing pings is left to
`record()` in it.

Only one game uses it so far: Somewhere, the Sun Still Rises (`sun-still-rises`).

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
      "apk":      {"url": "https://github.com/.../sun-still-rises-v0.0.10-beta-android.apk", "sha256": "…", "size": 111054895},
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
[sun-still-rises-releases](https://github.com/curtiszimmerman/sun-still-rises-releases) with a
`latest.json` beside the builds, holding exactly the `latest` object above.
`scripts/publish_release.sh` in the game's repo writes it. GitHub always serves the newest
release's copy at

    https://github.com/curtiszimmerman/sun-still-rises-releases/releases/latest/download/latest.json

and the server fetches it from there, keeping it for five minutes. Publishing a release is all it
takes to update the server.

## Running it

    python3 api/server.py --port 8090

It uses only the Python standard library. `--latest FILE` reads the newest version from a local
file instead of GitHub, which is handy for testing an update against a build on this machine.
