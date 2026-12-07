# Web application

The web interface is a separate application entry point. It reuses the database and service layer but does not start, embed or remotely control the Qt desktop application.

## Choose a runtime

Desktop application:

```bash
python main.py
```

Web application:

```bash
pip install -r requirements-web.txt
python web_main.py
```

The default address is `http://127.0.0.1:8765`.

## Docker Compose

```bash
docker compose up --build
```

Compose mounts low-latency persistent SQLite state as `/state`, the image library as `/archive`, and regenerable SSD caches as `/cache`. Keeping the database off an HDD-backed archive is important for responsive Preview, Viewer and slideshow queries.

Copy `.env.example` to `.env` and select the library root:

```dotenv
DANBOORU_STATE_DIR=/srv/danbooru-manager-state
DANBOORU_ARCHIVE_DIR=/path/to/images
DANBOORU_CACHE_DIR=/srv/danbooru-manager-cache
DANBOORU_IMPORT_DIR=/path/to/existing/images
```

The resulting host layout is:

```text
/srv/danbooru-manager-state/
  danbooru_manager.db

/path/to/images/
  2026/
    <category-folder>/

/srv/danbooru-manager-cache/
  thumbnails/
    active/
    saved/
    rejected/
  originals/
    cache/
```

Categories without an explicit output path are saved as `/archive/<current-year>/<category-folder>`. The current year is evaluated for every save, so a continuously running container switches years automatically. The year directory is created during startup and also on demand when saving. Existing posts retain their stored `/archive/<old-year>/...` paths and remain in their previous year directories. Categories with an explicit output path continue using that override and must be cleared if they should follow the automatic year layout.

### Migrate an existing Compose installation

Stop the container before copying SQLite so its WAL is cleanly checkpointed. Keep the old database as a backup until the new state mount is verified:

```bash
sudo docker compose down
ARCHIVE_DIR=/path/to/images
STATE_DIR=/srv/danbooru-manager-state
CACHE_DIR=/srv/danbooru-manager-cache
CURRENT_YEAR=$(date +%Y)
sudo mkdir -p "$STATE_DIR" "$ARCHIVE_DIR/$CURRENT_YEAR" "$CACHE_DIR"
sudo cp -a "$ARCHIVE_DIR/.danbooru_manager/danbooru_manager.db" "$STATE_DIR/danbooru_manager.db"
sudo chown -R 1000:1000 "$STATE_DIR" "$ARCHIVE_DIR/$CURRENT_YEAR" "$CACHE_DIR"
sudo docker compose up -d --build
```

Set `DANBOORU_STATE_DIR=/srv/danbooru-manager-state` in `.env` before starting. Keep the old `.danbooru_manager` directory as a backup until the web interface shows the existing posts, presets and configuration. Do not start with an empty state directory unless a new database is intended.

The container runs as UID/GID `1000:1000` by default. Make sure the Manager data, current year and SSD cache directories are writable by that account:

```bash
sudo chown -R 1000:1000 /srv/danbooru-manager-state
sudo chown -R 1000:1000 /srv/danbooru-manager-cache
```

For a server using another account, set `PUID` and `PGID` before starting Compose.

It binds port 8765 to localhost only by default. To permit a desktop application on the trusted LAN to connect, create a `.env` beside `docker-compose.yml`:

```dotenv
DANBOORU_WEB_BIND=0.0.0.0
DANBOORU_DESKTOP_API_TOKEN=replace-with-a-long-random-secret
```

Then recreate the container with `docker compose up -d --build`. Select **Remote Docker** on the desktop application's first start, enter `http://SERVER-IP:8765`, and use the same token. The database stays in Docker; database operations and media are transferred through HTTP. Use HTTPS through a reverse proxy for untrusted networks because plain HTTP does not encrypt the token or content.

## Optional web update service on Linux

The **Config → Manager-Update** form queues an update on the NAS. A systemd
timer checks for requests every ten seconds. The host service verifies the clean
`master` checkout, pulls from `origin` with fast-forward only, builds the
image, recreates the Manager and waits for HTTP to come back. A failed pull or
build leaves the running container in place. The status shows the failed step or
the deployed commit. Local edits to tracked files need to be handled before using
the updater. Keep server settings in `.env`.

Install once on the NAS from the checkout containing these files. The example
units use `steven`, the repository under `/home/steven/Gitzeug`, and the default
SSD state directory. Adjust the installed service's `User` and `ExecStart` to
match your installation. The service account needs GitHub access for the
configured remote and access to Docker. The queue inside the state directory must
be writable by the service account and the container UID/GID.

```bash
sudo install -d -o 1000 -g 1000 -m 770 /srv/danbooru-manager-state/web-update
sudo install -D -m 755 scripts/web-update.sh /usr/local/libexec/danbooru-manager-web-update
sudo install -m 644 deploy/systemd/danbooru-manager-update.service /etc/systemd/system/
sudo install -m 644 deploy/systemd/danbooru-manager-update.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now danbooru-manager-update.timer
```

Generate a separate token with `openssl rand -hex 32`. Put it in the server's
`.env` as `DANBOORU_WEB_UPDATE_TOKEN` and apply the new configuration once with
`sudo docker compose up -d --build`. Use the token in the Config form and access
the form through HTTPS or a trusted local connection. The feature is disabled
when the token is unset. View host-side details with
`sudo journalctl -u danbooru-manager-update.service -n 100 --no-pager`.

## Shared database

The desktop and web applications use the same SQLite schema. SQLite WAL mode and the existing write coordinator keep access orderly inside each process. For the first deployment, avoid running Fetch or maintenance writes in both applications at the same time. Read-only Preview and Viewer access can coexist with a Fetch.

Container paths override path values stored by a desktop installation. This allows a Windows-created database to be mounted into the Linux container while database state, archived images and regenerable caches use storage appropriate to their access patterns.
Stored Windows thumbnail paths are matched by their portable filename inside the active, saved and rejected thumbnail mounts.
Viewer media prefers local originals and archived files, then Danbooru's large/original URL. Grid thumbnails are used in the Viewer only as a final fallback.
With **Fit** enabled, Viewer media is contained within both the available width and height. Disabling **Fit** shows the native image size in a scrollable area.

## Current web scope

Preview and Slideshow accept date filters in the search field alongside tags. Use
`saved:10d..2d` for posts saved two to ten days ago, `changed:0d` for a status
change today, or `published:2026-11-01..2026-11-30` for a Danbooru publication date
range. Dates are inclusive UTC calendar days. With comma-separated alternatives
in Slideshow, date filters apply to every tag group. Slideshow includes saved
posts only. The last status change is recorded from this version onwards, with
existing timestamps for saved, rejected, known and selected posts as fallbacks.

Right-click a Preview card to save, assign a category, reject, mark High
Potential or set a personal score from 1 to 10. Actions apply to the clicked
card. Preview and Slideshow info show Artist, Character, Copyright, General and
Meta in desktop order.

- Manual Fetch with progress and cooperative cancellation.
- Shared Fetch presets with load, save, delete and execution support for tag queries and Danbooru saved searches.
- Automatic Fetch with a configurable interval.
- Consecutive-known-post stopping through the shared Fetch service.
- Endless Preview loading with a configurable batch size.
- A dedicated saved-post slideshow with AND (`tag +tag`), exclusion (`-tag`) and comma-separated OR filters, a configurable interval, sequential/random playback and history navigation. Left click goes back and right click advances. `Delete` removes the final file, clears its saved path, rejects the database post and advances. Dedicated controls open the original post, toggle metadata/tags or open the current post in the full Viewer and return to the slideshow. Fullscreen mode shows only the image and an exit button; slideshow settings persist in the browser.
- Persisted Preview controls for 50-200 posts per endless-scroll request and 120-600 px thumbnail tiles.
- Desktop-equivalent sorting for post ID, Danbooru score, live tag-based Preselection, LLM score, personal rating, rating class, status, category, save/seen time, resolution and file size.
- Combinable status checkboxes matching the desktop Preview filter, with New and Potential enabled by default.
- Preselection scores on cards and Viewer details plus Best, Worst and Average values for the complete active filter result.
- Single-click and Shift-click range selection in Preview with double-click Viewer opening and bulk New, Potential, Rejected, Saved and Known status changes. Rejected posts leave a matching worklist immediately after the bulk transaction succeeds.
- Bulk status changes support selections spanning many endless-scroll batches. Status lookups are chunked internally for SQLite while the update itself remains one transaction.
- Viewer navigation across all posts matching the active status, search and sorting.
- Desktop-style Viewer with the surrounding-post thumbnail strip, typed tag panels, tag metadata, status actions, rating and category controls.
- Desktop Viewer shortcuts: arrow keys for navigation, `1`-`5` for rating, `H`/`N`/`Delete` for status, `O` for the original post, `F` for the real final-save workflow and `Esc` to return.
- Optional automatic navigation to the next matching post after a status change; the checkbox value is persisted in the shared SQLite settings.
- A twelve-post review history keeps recently rejected or otherwise filtered-out posts available through Previous/Next and the thumbnail strip until the Viewer is left or the Preview search is reloaded.
- Final saving through the shared desktop service, including category selection, filename rules, original download and the mounted archive directory.
- Right-click tag actions in the Viewer and Tags tab for filename and Fetch exclusions, manual scores, legacy scoring and all automatic scoring usage flags.
- Viewer context actions apply the confirmed database state to every visible occurrence of the edited tag immediately.
- Post status, rating and category changes.
- Category rules supply the same automatic suggestions as the desktop Preview; selecting another Viewer category stores a manual override.
- Media endpoints use lightweight database lookups and browser caching so large Preview batches do not repeat full Viewer-detail work per thumbnail.
- Preselection rankings are built from score-relevant tags only and reused across subsequent batches and Viewer navigation. Status and save actions update the affected cached result directly, avoiding a full ranking rebuild before advancing to the next post.
- The Fetch page retains the latest automatic Fetch start, finish and outcome in SQLite and displays them after restarts.
- Tag aliases, manual scores and exclusion flags.
- Category creation and deletion.
- Basic configuration and database maintenance status.

The web Importer scans `DANBOORU_IMPORT_DIR`, which Compose mounts read-only as `/import`. Paths entered in the web interface are relative to that root and cannot escape it. After Post-ID/MD5 review, selected files are copied with the current filename rules into the active `<current-year>/<category>` archive; source files remain untouched.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DANBOORU_WEB_HOST` | `127.0.0.1` | Listen address outside Docker |
| `DANBOORU_WEB_PORT` | `8765` | HTTP port |
| `DANBOORU_DATA_DIR` | `./danbooru_manager_data` outside Compose; `/state` in Compose | Database state root |
| `DANBOORU_DATABASE_FILE` | `<data>/danbooru_manager.db` | Optional explicit SQLite path |
| `DANBOORU_OUTPUT_DIR` | `./danbooru_saved` | Saved-file root |
| `DANBOORU_ARCHIVE_DIR` | required by Compose | Host library directory mounted as `/archive` |
| `DANBOORU_CACHE_DIR` | required by Compose | Host SSD directory mounted as `/cache` for thumbnails and downloaded media cache |
| `DANBOORU_IMPORT_DIR` | required by Compose | Existing collection mounted read-only as `/import` |
| `DANBOORU_ARCHIVE_ROOT` | `/archive` in Docker | Container library root used for automatic `<current-year>/<category>` output |
| `DANBOORU_CACHE_ROOT` | `/cache` in Docker | Container cache root; Compose maps this to `DANBOORU_CACHE_DIR` |
| `DANBOORU_IMPORT_ROOT` | `/import` in Docker | Read-only server source root used by the web Importer |
| `DANBOORU_WEB_BIND` | `127.0.0.1` | Host address used by the Compose port mapping; use `0.0.0.0` for trusted-LAN access |
| `DANBOORU_DESKTOP_API_TOKEN` | empty/disabled | Bearer token enabling the remote desktop database API |
| `PUID` / `PGID` | `1000` / `1000` | Runtime UID/GID used by Docker Compose |
| `DANBOORU_STATE_DIR` | required by Compose | Host SSD directory mounted as `/state` for persistent SQLite state |
