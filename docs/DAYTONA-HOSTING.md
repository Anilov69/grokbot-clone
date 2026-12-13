# Hosting Grokbot on Daytona

[Daytona](https://www.daytona.io) runs disposable Linux "sandboxes" in the cloud.
You get a persistent sandbox with a public HTTPS URL for one port, which is
enough to host Grokbot.

This guide is written for a first-time server user. Everything is done by
`scripts/deploy-daytona.sh`; you only set a few environment variables.

> **Status:** the script and these notes were written against Daytona's docs and
> the official `daytona` CLI (v2.12). No real sandbox was created while writing
> them, so the first run may need a small fix. If something fails, run
> `./scripts/deploy-daytona.sh status` and read the error - most are covered in
> [Troubleshooting](#troubleshooting).

---

## 1. What you need

| Thing | Where to get it | Needed? |
| --- | --- | --- |
| Daytona account | <https://app.daytona.io> (sign up) | yes |
| Daytona API key | Dashboard -> **Keys** -> *Create key* | yes |
| LLM API key (`LLM_API_KEY`) | Your model provider (OpenAI, Anthropic, OpenRouter, ...) | yes for the bot to answer |
| LLM base URL (`LLM_BASE_URL`) | Only if your provider is not OpenAI-compatible-by-default, e.g. `https://openrouter.ai/api/v1` | usually |
| Composio key (`COMPOSIO_API_KEY`) | <https://composio.dev> | optional, for app plugins |

Daytona gives new accounts free credits; the user of this repo has $200 of
credits, which is plenty for a small bot (the sandbox costs by the resources it
allocates while it runs - see [Costs](#costs)).

---

## 2. Install the Daytona CLI (optional)

The deploy script installs the CLI itself if it is missing
(`curl -fsSL https://github.com/daytona/clients/releases/latest/download/install.sh | sh`,
which puts it in `~/.local/bin`). If you prefer to do it by hand:

```bash
curl -fsSL https://github.com/daytona/clients/releases/latest/download/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
daytona login            # opens a browser; or: daytona login --token "$DAYTONA_API_KEY"
daytona whoami           # check it worked
```

You can also skip `daytona login` entirely: if `DAYTONA_API_KEY` is set, the
script logs in with it.

---

## 3. Run the deploy script

From your checkout of the repo:

```bash
export DAYTONA_API_KEY="dtn_..."          # from the Daytona dashboard
export LLM_API_KEY="sk-..."               # your model provider key
export LLM_BASE_URL="https://api.openai.com/v1"   # adjust to your provider
# optional:
export COMPOSIO_API_KEY="..."

./scripts/deploy-daytona.sh
```

The first run takes several minutes: it creates the sandbox, installs git and
Node 22, clones `https://github.com/Anilov69/grokbot-clone`, runs
`npm install && npm run build`, writes `.env`, starts the server on port 8787
and prints something like:

```
Grokbot is deployed on Daytona.

  Public URL : https://8787-sbx-1a2b3c4d.proxy.daytona.work
  Sandbox    : sbx-1a2b3c4d  (name: grokbot)
  Data dir   : /home/daytona/grokbot/data
```

Open the **Public URL** in your browser and log in.

`SESSION_SECRET` is generated once and saved in the sandbox `.env`, so logins
survive restarts. If you set `SESSION_SECRET` yourself it is used instead.

The sandbox id is remembered in `~/.local/state/grokbot-daytona/sandbox-id`, so
later runs reuse the same sandbox. Running the script again is the same as
`deploy`: it reuses the sandbox, pulls the latest code and restarts.

---

## 4. Everyday commands

```bash
./scripts/deploy-daytona.sh update    # git pull + rebuild + restart
./scripts/deploy-daytona.sh logs      # last 200 lines of the server log
./scripts/deploy-daytona.sh status    # sandbox info + server pid + log tail
./scripts/deploy-daytona.sh url       # print the public URL
./scripts/deploy-daytona.sh ssh       # shell inside the sandbox
./scripts/deploy-daytona.sh restart   # restart the server only
./scripts/deploy-daytona.sh stop      # stop the sandbox (disk data kept)
./scripts/deploy-daytona.sh start     # start it again
./scripts/deploy-daytona.sh destroy   # delete the sandbox (data gone!)
```

Inside the sandbox (via `ssh`) the useful paths are:

| Path | What |
| --- | --- |
| `~/grokbot/app` | the cloned repo |
| `~/grokbot/app/.env` | configuration (chmod 600) |
| `~/grokbot/server.log` | server output |
| `~/grokbot/server.pid` | server process id |
| `~/grokbot/data` | default data dir (set `GROKBOT_DATA_DIR` to change) |

---

## 5. Updating the deployed bot

Two ways:

1. **From the sandbox:** `./scripts/deploy-daytona.sh update` - it runs
   `git pull --ff-only`, rebuilds and restarts.
2. **Manual** (inside `daytona sandbox ssh <id>`):
   `cd ~/grokbot/app && git pull && cd server && npm install && npm run build`,
   then restart: `kill $(cat ~/grokbot/server.pid); cd ~/grokbot/app/server && setsid nohup node --env-file=../.env dist/index.js >> ~/grokbot/server.log 2>&1 & echo $! > ~/grokbot/server.pid`
   (or simply run `./scripts/deploy-daytona.sh update` from your laptop)

To change `.env` settings, edit `~/grokbot/app/.env` in the sandbox and run
`./scripts/deploy-daytona.sh restart`. (Re-running `deploy` rewrites `.env` from
your environment variables, so keep the values there if you rely on that.)

---

## 6. Data persistence

Grokbot keeps its SQLite database, uploads and other state under
`GROKBOT_DATA_DIR` (default `data/` in the repo). The deploy script sets:

- **Without a volume:** `GROKBOT_DATA_DIR=$HOME/grokbot/data`.
- **With `DAYTONA_VOLUME` set:** `GROKBOT_DATA_DIR=/mnt/grokbot-data`
  (a Daytona volume mounted into the sandbox).

Why this matters:

- A **persistent sandbox keeps its disk** across stop/start and pause/resume,
  so the data survives normal pausing.
- Deleting the sandbox (`destroy`), or a sandbox that gets recreated, loses the
  disk. A **volume** survives sandbox deletion and can be re-attached, so it is
  the safe place for the SQLite database.

To use a volume:

```bash
export DAYTONA_VOLUME=grokbot-data     # name; created if missing
export DAYTONA_VOLUME_SIZE=10          # GiB
./scripts/deploy-daytona.sh
```

Caveat: a sandbox with a volume attached cannot be paused (Daytona limitation),
so the script's default idle action is `stop`, which keeps the disk and data.

Back up the SQLite file from time to time:

```bash
daytona sandbox exec <id> -- sh -c 'cp -r "$HOME/grokbot/data" /tmp/backup'
```

(Or download it with `daytona sandbox cp`.)

---

## 7. Daytona-specific caveats

- **One public port.** Daytona previews ports as
  `https://<port>-<sandbox-id>.proxy.daytona.work`. Grokbot serves the API and
  the built web app from the same port (8787), so one port is enough. The URL
  is public (`--public`); anyone with the link reaches the login page, so use a
  strong password.
- **HOST must be `0.0.0.0`.** The server defaults to `127.0.0.1`
  (`server/src/env.ts`), which would only listen inside the sandbox. The deploy
  script writes `HOST=0.0.0.0` into `.env`; don't remove it.
- **Auto-stop / idle timeout.** Persistent sandboxes can be paused or stopped
  when idle (the CLI help mentions a short default platform lifecycle unless
  your project overrides it). The script creates the sandbox with
  `--idle-timeout` (default `1h`, `DAYTONA_IDLE_TIMEOUT`) and
  `--on-idle-timeout stop` (`DAYTONA_ON_IDLE_TIMEOUT`). If the URL stops
  answering, run `./scripts/deploy-daytona.sh start` and reload. Your project's
  limits on the Daytona dashboard may cap the timeout.
- **URL may change if the sandbox is recreated.** The script re-exposes the port
  and rewrites `APP_URL`/`SERVER_URL` on every deploy.
- **No default image?** If `sandbox create` fails with
  `DEFAULT_IMAGE_NOT_CONFIGURED`, register one and pass it:
  `daytona image create ubuntu --ref ubuntu:24.04` then
  `DAYTONA_IMAGE=ubuntu ./scripts/deploy-daytona.sh`. A glibc-based image
  (Ubuntu/Debian) is required - the Node tarball does not run on Alpine.
- **Resource units.** In the current CLI, `--cpu` is *cores* (`1` core = 2
  vCPUs), `--memory` and `--disk` are *MiB*. Defaults in the script: 2 cores,
  4096 MiB RAM, 10240 MiB disk. Tune with `DAYTONA_CPU`, `DAYTONA_MEMORY`,
  `DAYTONA_DISK`.
- **Builds are heavy.** `npm install` downloads Electron tooling and the web
  build needs a few minutes on a small sandbox. The script disables Electron
  binary downloads (`ELECTRON_SKIP_BINARY_DOWNLOAD=1`) since the server does not
  need them.
- **Secrets.** The API keys you export are written to `.env` inside the
  sandbox. They are not committed to git (`.env` is ignored), but anyone who
  can access the sandbox can read them.

---

## 8. Costs

Daytona charges for the resources a sandbox allocates while it runs (CPU,
memory, disk) and for volumes. With $200 of credits and a 2-core / 4 GiB
sandbox you can run it continuously for a long time, but if you leave it idle
stopping it (`./scripts/deploy-daytona.sh stop`) is free and safe. Check
<https://www.daytona.io/pricing> for current rates.

---

## 9. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Not logged in` | `export DAYTONA_API_KEY=...` or `daytona login` |
| `DEFAULT_IMAGE_NOT_CONFIGURED` | Register an image: `daytona image create ubuntu --ref ubuntu:24.04`, then `DAYTONA_IMAGE=ubuntu ./scripts/deploy-daytona.sh` |
| `Could not determine the new sandbox id` | Run `daytona sandbox list --all` and check the output shape; set `DAYTONA_SANDBOX_ID=<id>` |
| URL opens but the page hangs / 502 | Server not up: `./scripts/deploy-daytona.sh logs`. Common causes: `.env` missing values, build failed, wrong `HOST` |
| `EADDRINUSE` in the log | Old process still running: `./scripts/deploy-daytona.sh restart` |
| `npm run build` fails | Run `./scripts/deploy-daytona.sh ssh`, then `cd ~/grokbot/app && npm install && npm run build` to see the full error |
| Sandbox stopped by itself | Idle timeout: `./scripts/deploy-daytona.sh start`, and consider a longer `DAYTONA_IDLE_TIMEOUT` |
| Login does not stick | `SESSION_SECRET` changed (e.g. `.env` rewritten): set a fixed `SESSION_SECRET` |

---

## 10. How the pieces fit

```
your laptop ──> daytona CLI ──> Daytona sandbox (Linux)
                                  ├─ ~/grokbot/app        (git clone)
                                  ├─ ~/grokbot/app/.env   (generated)
                                  ├─ node 22 in ~/.local/node
                                  ├─ server: node dist/index.js  (port 8787, HOST=0.0.0.0)
                                  └─ public URL: https://8787-<sandbox>.proxy.daytona.work
                                        └─ SQLite data in GROKBOT_DATA_DIR (volume if configured)
```

The script uses only the documented CLI surface: `daytona login`,
`daytona sandbox create/get/list/start/stop/delete/exec/ssh`,
`daytona sandbox port expose/endpoints/preview-url` and `daytona volume create`.
