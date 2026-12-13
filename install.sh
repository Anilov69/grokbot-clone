#!/usr/bin/env bash
#
# Grokbot one-step installer.
#
#   bash install.sh
#
# It checks Node.js, installs the dependencies, creates .env (with a random
# SESSION_SECRET) if you don't have one, builds the app and keeps the server
# running, restarting it if it ever stops. Press Ctrl+C to quit.
#
# Requirements: Node.js 22 or newer and npm (they come together from
# https://nodejs.org). Everything else is installed automatically.

set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
warn() { printf '\n\033[1;33m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

# Read one value from .env (empty string when unset).
get_env() {
  [ -f .env ] || { echo ""; return; }
  KEY="$1" node -e 'process.loadEnvFile(".env"); console.log(process.env[process.env.KEY] ?? "")'
}

# Set KEY=value in .env, replacing the existing line or appending it.
set_env() {
  KEY="$1" VALUE="$2" node -e '
    const fs = require("node:fs");
    const k = process.env.KEY, v = process.env.VALUE;
    let s = fs.readFileSync(".env", "utf8");
    const re = new RegExp("^" + k + "=.*$", "m");
    s = re.test(s) ? s.replace(re, k + "=" + v) : s.replace(/\n?$/, "\n" + k + "=" + v + "\n");
    fs.writeFileSync(".env", s);
  '
}

# 1. Are we in the right folder?
[ -f package.json ] && [ -f .env.example ] || fail "Run this from the grokbot-clone folder (install.sh is missing next to package.json)."

# 2. Node.js and npm
command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Download the LTS version from https://nodejs.org, install it, then run this again."
command -v npm >/dev/null 2>&1 || fail "npm was not found (it normally comes with Node.js). Reinstall Node.js from https://nodejs.org."

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  fail "Node.js $(node -v) is too old. Grokbot needs Node.js 22 or newer. Download it from https://nodejs.org, install it, then run this again."
fi
say "Found Node.js $(node -v) and npm $(npm -v)."

# 3. Dependencies (this is the slow part: a few minutes the first time).
say "Installing dependencies (this can take a few minutes)..."
if ! npm ci; then
  fail "Could not install dependencies (see the error above). If it mentions better-sqlite3 or node-gyp, install Python 3 and a C++ compiler, or use the Docker install instead (docs/INSTALL.md, part B)."
fi

# 4. Settings file.
if [ ! -f .env ]; then
  cp .env.example .env
  say "Created .env from .env.example."
fi

if [ -z "$(get_env SESSION_SECRET)" ]; then
  set_env SESSION_SECRET "$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  say "Generated a random SESSION_SECRET in .env."
fi

if [ -z "$(get_env LLM_API_KEY)" ] && [ -z "$(get_env XAI_API_KEY)" ]; then
  if [ -t 0 ]; then
    printf '\nPaste your AI provider API key (from https://console.x.ai), or press Enter to add it later: '
    read -r API_KEY || API_KEY=""
    if [ -n "$API_KEY" ]; then
      set_env LLM_API_KEY "$API_KEY"
      say "Saved LLM_API_KEY in .env."
    fi
  fi
  if [ -z "$(get_env LLM_API_KEY)" ] && [ -z "$(get_env XAI_API_KEY)" ]; then
    warn "No AI key yet: open .env in a text editor and set LLM_API_KEY (get one at https://console.x.ai)."
    warn "Grokbot will start, but it can't answer until the key is set."
  fi
fi

# 5. Build.
say "Building Grokbot..."
npm run build

# 6. Run the server, restarting it if it stops.
PORT="$(get_env PORT)"
PORT="${PORT:-8787}"
URL="http://localhost:${PORT}"

trap 'printf "\n"; say "Grokbot stopped."; exit 0' INT TERM

say "Grokbot is ready. Open ${URL} in your browser."
say "Keep this window open. Press Ctrl+C to stop."
while true; do
  npm start || true
  warn "Grokbot stopped unexpectedly. Restarting in 5 seconds... (Ctrl+C to quit)"
  sleep 5
done
