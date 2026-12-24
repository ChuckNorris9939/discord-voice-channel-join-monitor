# discord-voice-channel-join-monitor

A Discord bot that posts a message when someone joins or leaves a voice channel, logs every join, leave and switch, and shows the result in a web dashboard. It also looks after a support forum and can record voice channels. Current version: 2.1.0, built on py-cord with an embedded Flask server and a React frontend.

![Statistics page with rankings of users and channels, activity by weekday and session lengths](docs/images/statistics.png)

> Voice recording does not work at the moment because of Discord's DAVE encryption. See [Voice recording and DAVE](#voice-recording-and-dave). Logging and statistics are not affected.

## What it does

When someone joins or leaves a voice channel, the bot posts a message with their name and the channel to a text channel you choose (`JOIN_LOGS_ID`). A few minutes after activity it also posts a summary of who is in voice at that point. The delay is 7 minutes by default, and you can change it or turn the summary off on the settings page. Switches between channels are logged but not announced, and channels in `HIDDEN_CHANNELS` are left out of both. The messages are in German.

The bot writes every join, leave and channel switch to a SQLite database, together with the username, global display name and server nickname. From these events the dashboard works out how long each session lasted. It shows time per user and per channel, an AFK ranking, activity by hour and weekday, and the longest sessions, for a preset period or your own date range. The raw log is there too, with filters for each column.

In the support forum, a thread without activity gets a warning after 48 hours and a reminder after 72. After 96 hours the bot closes it.

Recording saves one MP3 per user plus a mixed one. With speech-to-text enabled (Google Cloud Speech, or Vosk for offline use), saying "Okay Garmin, Video speichern" in the channel saves the recording.

The bot also deletes old recordings, by default after 72 hours, and old messages in its log channels.

## Screenshots

All names and numbers in the screenshots are made up.

The overview shows the bot's status, the recorder controls and the storage used:

![Overview page with bot status, recorder controls and storage](docs/images/overview.png)

The join logs can be searched and filtered by column:

![Join logs page with a table of join, leave and switch events](docs/images/logs.png)

## Installation

You need Docker with the Compose plugin and a Discord bot token. The bot uses the server members and message content intents, so enable both in the Discord developer portal.

```bash
git clone https://github.com/ChuckNorris9939/discord-voice-channel-join-monitor.git
cd discord-voice-channel-join-monitor
cp env.example .env      # then fill in DISCORD_TOKEN
docker compose up -d --build
```

The dashboard is then at `http://localhost:8083`. It is only reachable from the machine itself, because the app has no login of its own.

The database, logs and recordings are in `data/`, which is mounted into the container. The `/delete` command posts a random picture from `data/assets/images/`, so put at least one there if you want to use it.

To run the bot without Docker you need Python 3.10 or newer, `ffmpeg` and Node.js 22:

```bash
npm --prefix frontend ci && npm --prefix frontend run build
pip install -r requirements.txt
python main.py
```

## Configuration

Only `DISCORD_TOKEN` is required. You can set everything else in `.env` or later on the settings page:

| Variable | Default | Purpose |
|---|---|---|
| `DISCORD_TOKEN` | none | bot token |
| `PORT` | `8083` in `env.example` | web server port; `docker-compose.yml` expects 8083 |
| `DISCORD_SERVER_ID` | none | your server |
| `JOIN_LOGS_ID` | none | text channel for the join and leave messages |
| `BOT_LOGS_ID` | none | text channel for the bot's own status messages and errors |
| `TECHSUPPORT_CHANNEL_ID` | none | forum channel to look after |
| `AFK_CHANNEL_ID`, `HIDDEN_CHANNELS` | none | AFK channel, and channels to leave out |
| `GARMIN_AUTO_JOIN_ENABLED` | `false` | join voice channels automatically |
| `GARMIN_AUTO_JOIN_CHANNELS` | none | which ones, as comma-separated channel IDs |
| `STT_ENGINE` | `google` | `google` or `vosk` |
| `APP_TESTING_MODE` | `false` | send all bot messages to the testing channel |
| `TEMP_DAVE_FIX` | `false` | join voice channels without recording |

`env.example` lists the rest. Treat `.env` as the starting values for a new database: once you save the settings page, the stored values win and changes in `.env` no longer have an effect. `DISCORD_TOKEN`, `PORT` and `DISCORD_SERVER_ID` are always read from `.env`.

## Access control

To open the dashboard to others, put it behind a reverse proxy with [Authentik](https://goauthentik.io/) forward auth. The bot reads the user's groups from the `X-authentik-groups` header. Under Settings, Access Control, you can limit the dashboard as a whole, the join logs, the settings, the bot controls and the recordings to certain groups.

A user needs one of the groups listed for an area. Groups do not include each other, so list your admin group everywhere it should have access. Areas without a group are open to everyone who gets past the proxy.

Requests without the header are let through, which keeps local access working. Never publish the port directly. `docker-compose.override.example.yml` shows how to attach the bot to a proxy network instead.

## Slash commands

| Command | Purpose |
|---|---|
| `/users` | list everyone in a visible voice channel |
| `/viewlogs` | show the last 10 join events (administrators only) |
| `/close` | close the current support thread |
| `/delete` | delete messages in the current channel |
| `/garmin-start`, `/garmin-stop`, `/garmin-save` | control the recording |
| `/garmin-health` | show the recording status |
| `/garmin-autojoin` | show, enable or disable auto-join |

## Voice recording and DAVE

Since 2 March 2026 Discord requires its DAVE end-to-end encryption for voice. py-cord 2.8.1, the version used here, can send encrypted audio but not receive it. Starting a recording fails, and the bot drops out of the channel.

Support for receiving was [merged into py-cord](https://github.com/Pycord-Development/pycord/pull/3159) on 7 December 2026 and is waiting for a release. Until then, turn on `TEMP_DAVE_FIX`. The bot then joins and stays in the channel without recording.

## Development

[CLAUDE.md](CLAUDE.md) describes the architecture, the frontend setup and the rules for changes. It is written for coding agents but works for people too.

`main.py` writes to `data/` as soon as it is imported, so mount a scratch directory over it when you run the tests:

```bash
docker run --rm -v "$(pwd)":/app -v /some/scratch/dir:/app/data -w /app \
  --entrypoint python dc_voice_monitor \
  -m unittest tests.test_main tests.test_api tests.test_voice_stats tests.test_rules
```

GitHub Actions runs the same tests on every push.
