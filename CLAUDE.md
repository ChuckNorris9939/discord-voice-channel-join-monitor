# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

A Discord bot that monitors voice channel joins/leaves, manages support forum threads, records voice conversations with optional Speech-to-Text, and exposes a Flask web dashboard. The project is primarily English-language (Discord messages, log output, and UI text are in English).

## Hard rules

Each of these is also enforced, by a deny rule or hook in `.claude/settings.json` or by a CI check (`.github/workflows/checks.yml`, which runs `tests/`). When a rule changes, change both.

- Never run `docker-compose`; always use `docker compose`. (deny rule)
- Never run tests against the live `data/` folder; mount a scratch directory at `/app/data`. (hook)
- Only run `scripts/dev_web.py` against a copy of `data/`. (hook)
- Install Python packages only inside a virtual environment (`.venv`), never system-wide. (hook)
- Never write a Flask view as `async def`. (CI)
- Every protected route needs `@require_group`; `/status` stays exempt. A new route must be added to the lists in `tests/test_api.py`. (CI)
- Never load scripts, styles or fonts from a CDN. (CI)
- Always use Blueprint's `PopoverNext`, never `Popover`. (CI)
- Always keep Discord IDs as strings. (CI)
- Never use a `:memory:` database in tests. (CI)
- Always keep the `data/` mount and `restart: unless-stopped` in the compose files, without a `deploy.restart_policy`. (CI)
- Never put secrets, Discord IDs, internal hosts, domains or IPs into tracked files; this repository is public. (CI, for the detectable part)

The hooks live in `.claude/hooks/` and match how a command is written, so they catch mistakes, not every possible spelling.

## Public and private files

This repository is public and holds everything needed to work on the project. What belongs to one installation stays in files that git ignores:

| File | Content |
|---|---|
| `.env` | token and server-specific settings |
| `data/` | database, logs, recordings, speech models |
| `docker-compose.override.yml` | host-specific networks and ports; start from `docker-compose.override.example.yml` |
| `CLAUDE.local.md` | private notes for agents: host, deployment state, open work |

To move to another server: clone the repository, stop the bot, copy these four over, then `docker compose up -d --build`. New general knowledge goes into `CLAUDE.md`, anything about a specific host or person into `CLAUDE.local.md`.

## Commands

### Running the bot

```bash
# use .venv for local installs (it is Python 3.8: main.py itself needs the container, see Testing)
source  .venv/bin/activate
# Local development
pip install -r requirements.txt
cp env.example .env  # then fill in DISCORD_TOKEN and other settings
python main.py

# Docker (recommended) - use the v2 plugin `docker compose`, NOT `docker-compose`:
# the host's docker-compose 1.29 fails on recreate with KeyError: 'ContainerConfig'
# against Docker Engine 28, after it has already stopped and renamed the old
# container (bot left offline). Fix: `docker rm <renamed container>`, then use v2.
docker compose up -d

# Docker (with build)
docker compose up --build -d

# Docker with health monitoring
docker compose -f docker-compose.health.yml up -d

# Build Docker image
docker build . -t dc_voice_monitor
# or
./build.sh
```

### Testing

```bash
python -m unittest tests.test_main tests.test_api tests.test_voice_stats tests.test_rules    # 58 tests, green
```

All suites pass. Things to know before extending them:

- **`main.py` needs Python 3.10+** (`X | None` syntax), but the repo `.venv` is 3.8. Anything importing `main` therefore only runs inside the container:
  `docker run --rm -v "$(pwd)":/app -v /some/scratch/dir:/app/data -w /app --entrypoint python dc_voice_monitor -m unittest tests.test_main tests.test_api`
  The second mount matters: importing `main` writes to `data/logs/`, and `data/` is the live volume.
  `tests.test_voice_stats` and `tests.test_rules` are 3.8-compatible and run in the venv directly.
- **`tests/test_main.py` gives each test a temp database file.** A `":memory:"` database cannot be used: `main.py` opens a new connection per operation and every `":memory:"` connection is a separate empty database. The `sqlite3.connect` patch must also call a saved reference to the real function — `main.sqlite3` is the same module object as `sqlite3`, so a naive patch recurses infinitely.
- Tests covering `on_voice_state_update` and the `/viewlogs` command were removed: they targeted the pre-py-cord command API, module-level config on `main` (config now lives in `config_loader`), and the dropped `user_joins` table. `on_voice_state_update` has since grown auto-join, AFK and hidden-channel branches, so testing it needs a fresh, much richer set of mocks.
- Removed alongside them: `test_web_interface.py` (contained no `TestCase`), `test_garmin_voice.py`, `test_aligned_recording.py`, `test_aligned_implementation.py` (imported `voice_recv` / `AlignedPerUserSink`, gone since the py-cord migration).

The py-cord migration dropped `discord-ext-voice-recv` and with it `AlignedPerUserSink`, which left a trail of dead files. All removed in one sweep: the five `test_*.py` benchmark scripts in the repo root, `garmin_voice_old.py`, `tests/garmin_voice_backup.py`, `tests/validate_recordings.py`, `tests/mixed.py` (hardcoded Windows paths) and `docs/ALIGNED_RECORDING_README.md`. Anything referencing `AlignedPerUserSink` or `voice_recv` is from that era and is dead by definition.

### Health checks

```bash
python health_check.py
./health_check.sh
curl http://localhost:8080/status
```

## Architecture

### Core files

- **[main.py](main.py)** (~3200 lines) — Discord bot + embedded Flask web server. Contains all Discord event handlers, slash commands, background tasks, SQLite schema + queries, and all Flask routes. This is the primary file.
- **[garmin_voice.py](garmin_voice.py)** (~1700 lines) — Voice recording system. Implements `LiveSTTMP3Sink`, a custom Discord audio sink that captures 48kHz stereo PCM, does silence compression, per-user track isolation, audio mixing, and optional real-time STT.
- **[voice_stats.py](voice_stats.py)** — Analytics for the `/statistics` dashboard. The log only stores discrete join/switch/leave events, so this reconstructs *sessions* by pairing them per user (a `switch` closes the running session and opens a new one for the destination channel). Rankings group by `user_id`/`channel_id` and display the newest name, because both get renamed over time. Sessions are capped at `MAX_SESSION_SECONDS` so a missed `leave` cannot dominate a ranking.
- **[config_loader.py](config_loader.py)** — Centralized settings. Priority is **SQLite `bot_settings` table → environment variable (`.env`) → hardcoded default**, i.e. `get_setting(DB_KEY_X, os.environ.get('X', 'default'))`: once a value exists in the database, the `.env` entry no longer has any effect. Saving the settings page writes every field, so a single save pins all of them. Follow this pattern when adding a setting; `APP_TESTING_MODE` additionally persists the env value into the database on first read.
- **[audio_cleanup_service.py](audio_cleanup_service.py)** — Deletes old recordings from `data/garmin-output/` and `data/aligned-recordings/` based on configurable retention hours. Runs every 6 hours as a background task.
- **[health_check.py](health_check.py)** — External health monitor that checks container status, `/status` endpoint, and Discord connectivity, with automatic restart on failure.

### Data flow

1. Discord voice events → `on_voice_state_update` in `main.py` → writes to `user_voice_events` SQLite table
2. Voice recording → `garmin_voice.py` `LiveSTTMP3Sink` → MP3 files in `data/garmin-output/` (optionally `data/aligned-recordings/`)
3. Settings changes via `/settings` web UI → written immediately to `bot_settings` SQLite table → read by `config_loader.py` on next access
4. All persistent data lives under `data/` (must be mounted as a volume in Docker)

### Database (SQLite at `data/user_log.db`)

Three tables, auto-created on startup:
- `user_voice_events` — voice join/leave/switch log (user_id, username, display_name_global, display_name_server, channel, event_type, timestamp). The two display-name columns were added later and are `NULL` on historic rows; startup runs an idempotent `ALTER TABLE` migration, and `voice_stats.py` selects `NULL` in their place if it reads an un-migrated database.
  - A `switch` row records the **destination** channel, so filtering the log by one channel hides the switch that *ended* a stay in it. Sessions look unclosed unless you also look at the user's other rows.
- `inactive_threads` — support forum thread tracking with escalation timestamps (warning → reminder → auto-close)
- `bot_settings` — key/value dynamic configuration store

### Background tasks (run inside the bot)

- **`check_inactive_threads_task`** (every 24h) — 3-stage escalation for inactive support threads: 48h warning → 72h reminder → 96h auto-close
- **`msg_purge_task`** (every 24h) — bulk-deletes messages older than configured threshold from JOIN_LOGS and BOT_LOGS channels (capped at 14 days due to Discord API limit)
- **`periodic_cleanup_task`** (every 6h) — triggers `AudioCleanupService`

### Web server (Flask on port 8080)

Key routes: `/` dashboard, `/view_join_logs`, `/statistics` (voice analytics, `?period=7d|30d|90d|365d|all`), `/garmin_recordings`, `/settings`, `/restart_bot`, `/status` (health JSON), `/cleanup/run`, `/garmin/start|stop|save|autojoin|stt_output`. Templates are in `templates/`.

Templates have no external dependencies — no CDN scripts or fonts. Charts on `/statistics` are hand-rolled CSS bars and inline SVG so the dashboard works without internet access. The same rule holds for the new UI (below): everything is bundled by Vite. Besides offline use this avoids sending visitors' IPs to third parties (GDPR, cf. the Google Fonts ruling LG München I, 3 O 17493/20).

### New web UI (`frontend/`, served under `/v2/`)

The UI is being migrated from the Jinja templates to **React 19 + Blueprint 6** (Vite, TypeScript) with a "Palantir Gotham" look. Both UIs run side by side until the migration is finished: the old one links to `/v2/`, the new one has a "Classic UI" link back.

- **No duplicated logic.** The Flask views and the `/api/*` endpoints are thin wrappers around the same helpers in `main.py`: `fetch_join_logs()`, `build_statistics()`, `list_recording_groups()`, `apply_settings()` / `current_settings()` / `find_vosk_models()`, `schedule_restart()`, `access_flags()`, `format_uptime()`. Change behaviour there, never in only one UI. The Garmin and cleanup endpoints already returned JSON and are used by both UIs unchanged.
- **API:** `/api/session` (user, groups, access flags, versions, testing mode), `/api/overview`, `/api/logs`, `/api/statistics`, `/api/recordings`, `/api/settings` (GET, POST JSON), `/api/restart` (POST). They sit behind the same `before_request` / `require_group` checks; `deny()` answers `/api/*` with a JSON 403 that carries the required and actual groups.
- **`/api/settings` uses the lowercase form field names as keys**, so the client posts the object back unchanged. `apply_settings()` writes every field, as the old form did: a missing key resets that setting to its default.
- **Serving:** `/v2/<path>` returns files from `frontend/dist/` (hashed `assets/` are cached for a year) and falls back to `index.html` for client-side routes. Without a build it answers 503. The Dockerfile builds the frontend in a `node:22-slim` stage.
- **Structure:** `src/components/ui.tsx` has the building blocks every page uses (Page, Panel, Kpi, KeyValueList, ErrorState, ...), `src/theme.css` the Gotham styling on top of Blueprint's dark theme (`--g-*` tokens map to Blueprint palette variables), `src/lib/` the API client, polling hook, session context and toaster. `pages/Dashboard.tsx` is the reference page.
- **Discord IDs stay strings** in the API and the frontend — 64-bit snowflakes lose digits as JavaScript numbers.
- **Use `PopoverNext`, not `Popover`.** Blueprint's legacy `Popover` renders at the top-left corner under React 19. Popovers inside `Table2` column headers don't receive clicks either, which is why the Join Logs filters sit in a toolbar.

Frontend development:

```bash
cd frontend && npm install
npm run build            # type check + production build into dist/
npm run dev              # Vite on :5173/v2/, proxies /api etc. to :9090
# web server only (no Discord login), against a COPY of data/ - saving settings writes to it:
docker run --rm -p 9090:9090 -v "$(pwd)":/app -v /path/to/data-copy:/app/data -w /app --entrypoint python dc_voice_monitor scripts/dev_web.py
```

### Web UI access control

The app has no login of its own — Authentik sits in front (SWAG/nginx forward auth) and injects `X-authentik-groups` / `X-authentik-username`. Authorization is enforced in `main.py`:

- `enforce_general_access` (a `before_request` hook) gates every path against `cfg.ACCESS_GROUP` — this also covers `/` and `/statistics`, which have no group of their own
- `@require_group('JOIN_LOGS_GROUP', …)` guards `/view_join_logs`
- `@require_group('SETTINGS_GROUP', …)` guards `/settings`
- `@require_group('BOT_CONTROL_GROUP', …)` guards `/restart_bot`, `/cleanup/run`
- `@require_group('RECORDINGS_GROUP', …)` guards `/garmin_recordings`, `/download_recording/*`, `/garmin/*`

`require_group` builds an async wrapper for `async def` views — a sync wrapper would leave the coroutine unawaited.

The five settings are configured at runtime under Settings → Access Control. Rules that matter when changing this:

- **Each setting holds a comma-separated list of groups, and holding any one of them grants access.** Discord roles are flat, not hierarchical — a user in `discord_Administrator` is normally *not* also in `discord_User+` — so every group that should reach an area must be listed there, including admins under general access.
- **An empty group setting means that area is unrestricted** — that is the default, so deploying cannot lock anyone out.
- **A request with no `X-authentik-groups` header is allowed through.** Only the proxy adds it, so this keeps direct/local access working. It also means the check is not a defence against anything that can already reach the container port.
- **`/status` is exempt** (`ACCESS_EXEMPT_PATHS`) — the Docker healthcheck and `health_check.py` poll it without going through the proxy, so gating it would mark the container unhealthy.
- Templates get `can_join_logs` / `can_settings` / `can_bot_control` / `can_recordings` from a context processor (the new UI from `/api/session`) to hide unusable controls. That is cosmetic; every protected route checks for itself.

**Flask is installed without the `async` extra, so Flask views must be `def`, never `async def`** — an async view returns HTTP 500 for everyone. `/restart_bot` had this bug; it hands its coroutine to the bot's loop with `asyncio.run_coroutine_threadsafe` and needs no `await` of its own. Restarting relies on `restart: unless-stopped` in the compose file: the process exits 0 after `bot.close()`, and only that policy brings it back (`on-failure` would not). A `deploy.restart_policy` block silently overrides `restart:`, so there must be none; check the effective policy with `docker inspect --format '{{json .HostConfig.RestartPolicy}}' discord-tanga-bot`.

### Voice recording is currently disabled (DAVE)

Discord enforced its DAVE end-to-end encryption for voice on 2 March 2026. py-cord up to 2.8.1 implements DAVE for *sending* only. **Reception was merged into py-cord `master` on 7 December 2026 (PR #3159) but is not in a release yet** (as of 24 December 2026, 2.8.1 is the latest on PyPI). Calling `start_recording()` therefore raises `'LiveSTTMP3Sink' object has no attribute '__sink_listeners__'`, which made the bot crash out of the channel on every join.

`TEMP_DAVE_FIX` (default `false`, toggle under Settings → Garmin) works around this: when on, `garmin_voice.py` connects to the channel and returns early instead of creating a `LiveSTTMP3Sink` — the bot stays in voice, records nothing. All three `start_recording()` call sites are guarded: the initial join, the restart-after-save path, and `_restart_recording()`.

The flag is read at join time, so flipping it applies to the next join without a restart. Turn it back off once a py-cord release with #3159 is installed and recording has been tested. Known before the upgrade:

- `Sink.write()` now receives `VoiceData | bytes`; `LiveSTTMP3Sink.write()` in `garmin_voice.py` expects raw bytes and most likely needs adapting. `start_recording(sink, callback)` and `MP3Sink` still exist.
- py-cord `master` needs Python 3.11+ (the image has 3.12).
- py-cord issue #3537 (open): while receiving, the bot's own playback can go silent when someone joins or leaves.

### STT engines

Configured via `STT_ENGINE` env var:
- `google` — Google Cloud Speech API (requires credentials)
- `vosk` — Offline model; model files must be downloaded and placed at `VOSK_MODEL_PATH` (default: `data/assets/models/`)

## Configuration

Copy `env.example` to `.env`. Required: `DISCORD_TOKEN`. Almost every setting can also be changed at runtime via the `/settings` web UI, which persists to the `bot_settings` table — and that stored value then wins over `.env` (see `config_loader.py` above). Treat `.env` as the initial value for a fresh database, not as an override.

`DISCORD_TOKEN` and `PORT` are the exception: they are read straight from the environment and are not in `bot_settings`.

Key env vars: `LOG_LEVEL`, `PORT` (default 8080), `STT_ENGINE`, `GARMIN_RECORDING_DURATION`, `GARMIN_SILENCE_COMPRESSION`, `APP_TESTING_MODE`, `TEMP_DAVE_FIX`.

## Docker notes

- Container name: `discord-tanga-bot`; `docker-compose.yml` publishes 8083 on localhost only (the app has no login of its own) and expects `PORT=8083` in `.env` (its health check polls that port)
- `data/` must be volume-mounted to persist the database, logs, and recordings across restarts
- System dependency `ffmpeg` is installed in the Dockerfile (required by pydub for MP3 output)
- Dockerfile health check pings `/status` every 30s
- The image is a two-stage build: `node:22-slim` builds `frontend/dist`, the Python stage copies it in. `.dockerignore` keeps `data/` out of the build context except `data/assets/images` and `data/assets/sounds`, which the image bundles.
