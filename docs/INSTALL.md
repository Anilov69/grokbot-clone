# Install Grokbot

Two ways to install it. Pick **A** if you are not sure.

## A. One command on your computer (recommended)

1. Install **Node.js 22 LTS** from https://nodejs.org: download it, open the
   file and keep clicking Next until it says Done.
2. Open a terminal **in the `grokbot-clone` folder**:
   - Windows: right-click the folder, choose *Open in Terminal* (or use Git Bash), or
   - macOS/Linux: open Terminal and `cd` into the folder.
3. Run:
   ```bash
   bash install.sh
   ```
   (On Windows, run it in **Git Bash** or **WSL**; plain PowerShell cannot run `.sh` files.)
4. When it asks, paste your AI key (get one at https://console.x.ai) and press Enter.
   You can also add it later to `.env` as `LLM_API_KEY`.
5. Open **http://localhost:8787** in your browser.

The script checks Node.js, installs everything, creates `.env` with a random
`SESSION_SECRET`, builds the app and keeps the server running. Leave the window
open; press **Ctrl+C** to stop. To start it again later, run `bash install.sh`
again (it keeps your existing `.env`).

## B. Docker (if you prefer containers)

1. Install **Docker Desktop** (or Docker + Compose on Linux).
2. In the `grokbot-clone` folder, create your settings file:
   ```bash
   cp .env.example .env
   ```
   Open `.env` in a text editor and set at least:
   - `SESSION_SECRET` - any long random text, or run
     `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
     and paste the result;
   - `LLM_API_KEY` - your AI key from https://console.x.ai.
3. Start it:
   ```bash
   docker compose up -d --build
   ```
   (This builds the image the first time; it can take a few minutes.)
4. Open **http://localhost:8787**.

Your chats and files are kept in a Docker volume, so they survive restarts and
rebuilds. Useful commands:

```bash
docker compose logs -f      # watch the server output
docker compose down         # stop it (data is kept)
docker compose down -v      # stop it and delete the data
```

## If something goes wrong

- **"Node.js is too old"** - install the LTS version from https://nodejs.org and run again.
- **It starts but cannot answer** - your `LLM_API_KEY` in `.env` is missing or wrong.
- **Installing dependencies fails while building `better-sqlite3`** - the
  native module needs a compiler on some systems. Install Python 3 and a C++
  build toolchain, or use the Docker install (part B).
- **Port already in use** - change `PORT` in `.env` (for example to `8788`) and run again.
- **More detail for each system** - see [BEGINNER-SETUP.md](BEGINNER-SETUP.md) and
  [FREE-HOSTING.md](FREE-HOSTING.md) for hosting it online.
