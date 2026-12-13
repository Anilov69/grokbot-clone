#!/usr/bin/env bash
# Deploy Grokbot to a sandbox on Daytona.io and print its public URL.
#
#   ./scripts/deploy-daytona.sh            # create/reuse the sandbox and deploy
#   ./scripts/deploy-daytona.sh update     # git pull + rebuild + restart
#   ./scripts/deploy-daytona.sh logs       # show the server log
#   ./scripts/deploy-daytona.sh status     # sandbox + server status
#   ./scripts/deploy-daytona.sh url        # print the public URL
#   ./scripts/deploy-daytona.sh ssh        # shell inside the sandbox
#   ./scripts/deploy-daytona.sh stop       # stop the sandbox (disk is kept)
#   ./scripts/deploy-daytona.sh start      # start it again
#   ./scripts/deploy-daytona.sh restart    # restart just the server
#   ./scripts/deploy-daytona.sh destroy    # delete the sandbox
#
# Required: DAYTONA_API_KEY (or an existing `daytona login`); SESSION_SECRET is
# generated once and kept on the sandbox if you do not set it.
# Recommended: LLM_API_KEY, LLM_BASE_URL.
# Optional: COMPOSIO_API_KEY, DAYTONA_VOLUME (persistent data volume), PORT,
#           DAYTONA_CPU (cores), DAYTONA_MEMORY (MiB), DAYTONA_DISK (MiB),
#           DAYTONA_IDLE_TIMEOUT, DAYTONA_IMAGE.
#
# See docs/DAYTONA-HOSTING.md for the step-by-step guide.
set -euo pipefail

PORT="${PORT:-8787}"
REPO_URL="${GROKBOT_REPO_URL:-https://github.com/Anilov69/grokbot-clone}"
SANDBOX_NAME="${DAYTONA_SANDBOX_NAME:-grokbot}"
IMAGE="${DAYTONA_IMAGE:-}"
CPU="${DAYTONA_CPU:-2}"             # CPU cores (1 core = 2 vCPUs)
MEMORY="${DAYTONA_MEMORY:-4096}"    # MiB
DISK="${DAYTONA_DISK:-10240}"       # MiB scratch disk
IDLE_TIMEOUT="${DAYTONA_IDLE_TIMEOUT:-1h}"
ON_IDLE_TIMEOUT="${DAYTONA_ON_IDLE_TIMEOUT:-stop}"
VOLUME="${DAYTONA_VOLUME:-}"
VOLUME_MOUNT="${DAYTONA_VOLUME_MOUNT:-/mnt/grokbot-data}"
VOLUME_SIZE="${DAYTONA_VOLUME_SIZE:-10}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE_DIR="${DAYTONA_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/grokbot-daytona}"
STATE_FILE="$STATE_DIR/sandbox-id"

export PATH="$HOME/.local/bin:$PATH"
SBX_ID="${DAYTONA_SANDBOX_ID:-}"

log() { printf '\n==> %s\n' "$*" >&2; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

ensure_cli() {
  command -v daytona >/dev/null 2>&1 && return 0
  log "Installing the Daytona CLI"
  curl -fsSL https://github.com/daytona/clients/releases/latest/download/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
  command -v daytona >/dev/null 2>&1 ||
    die "Daytona CLI install failed. See https://www.daytona.com/docs/cli"
}

ensure_login() {
  if [ -n "${DAYTONA_API_KEY:-}" ]; then
    daytona login --token "$DAYTONA_API_KEY" >/dev/null
  elif ! daytona whoami >/dev/null 2>&1; then
    die "Not logged in. Set DAYTONA_API_KEY, or run 'daytona login' once."
  fi
}

# Extract a sandbox id from CLI JSON (or plain text) on stdin.
extract_sbx_id() {
  if command -v python3 >/dev/null 2>&1; then
    python3 <(cat <<'PY'
import json, re, sys
name = sys.argv[1]
raw = sys.stdin.read().strip()
try:
    data = json.loads(raw)
except Exception:
    m = re.search(r'\bsbx[_-][A-Za-z0-9]+', raw)
    print(m.group(0) if m else "")
    raise SystemExit(0)

ID_KEYS = ("id", "sandboxId", "sandbox_id")

def by_name(node):
    if isinstance(node, dict):
        if node.get("name") == name:
            for k in ID_KEYS:
                if isinstance(node.get(k), str) and node[k]:
                    return node[k]
        for v in node.values():
            r = by_name(v)
            if r:
                return r
    elif isinstance(node, list):
        for it in node:
            r = by_name(it)
            if r:
                return r
    return ""

def first_id(node):
    if isinstance(node, dict):
        for k in ID_KEYS:
            if isinstance(node.get(k), str) and node[k]:
                return node[k]
        for v in node.values():
            r = first_id(v)
            if r:
                return r
    elif isinstance(node, list):
        for it in node:
            r = first_id(it)
            if r:
                return r
    return ""

print(by_name(data) or first_id(data))
PY
  ) "$SANDBOX_NAME"
  else
    grep -oE '"(id|sandboxId|sandbox_id)"[[:space:]]*:[[:space:]]*"[^"]+"' |
      head -1 | sed -E 's/.*"([^"]+)"$/\1/'
  fi
}

sandbox_exists() { [ -n "${1:-}" ] && daytona sandbox get "$1" >/dev/null 2>&1; }

# Run a command in the sandbox. Usage: sbx <timeout> <program> [args...]
sbx() {
  local timeout="$1"; shift
  daytona sandbox exec "$SBX_ID" --timeout "$timeout" -- "$@"
}

ensure_sandbox() {
  if [ -z "$SBX_ID" ] && [ -f "$STATE_FILE" ]; then SBX_ID="$(cat "$STATE_FILE")"; fi
  if [ -z "$SBX_ID" ]; then
    # Reuse a sandbox with our name if the state file is missing (other machine).
    SBX_ID="$(daytona sandbox list --all 2>/dev/null | extract_sbx_id || true)"
  fi
  if [ -n "$SBX_ID" ] && sandbox_exists "$SBX_ID"; then
    log "Reusing sandbox $SBX_ID"
  else
    log "Creating sandbox '$SANDBOX_NAME' (${CPU} cores, ${MEMORY} MiB RAM, ${DISK} MiB disk)"
    local args=(sandbox create --name "$SANDBOX_NAME" --persistent
      --cpu "$CPU" --memory "$MEMORY" --disk "$DISK"
      --idle-timeout "$IDLE_TIMEOUT" --on-idle-timeout "$ON_IDLE_TIMEOUT")
    if [ -n "$IMAGE" ]; then args+=(--image "$IMAGE"); fi
    if [ -n "$VOLUME" ]; then
      log "Attaching volume '$VOLUME' at $VOLUME_MOUNT"
      daytona volume create "$VOLUME" --size-gib "$VOLUME_SIZE" >/dev/null 2>&1 || true
      args+=(--volume "$VOLUME:$VOLUME_MOUNT")
    fi
    local out
    out="$(daytona "${args[@]}")"
    SBX_ID="$(printf '%s' "$out" | extract_sbx_id)"
    if [ -z "$SBX_ID" ]; then
      SBX_ID="$(daytona sandbox list --all | extract_sbx_id)"
    fi
    [ -n "$SBX_ID" ] || die "Could not determine the new sandbox id. Output was: $out"
    mkdir -p "$STATE_DIR"
    printf '%s\n' "$SBX_ID" > "$STATE_FILE"
  fi
  daytona sandbox start "$SBX_ID" >/dev/null 2>&1 || true
  sbx 5m true >/dev/null ||
    die "Sandbox $SBX_ID is not running. Try: daytona sandbox start $SBX_ID"
}

require_sandbox() {
  [ -n "$SBX_ID" ] || { [ -f "$STATE_FILE" ] && SBX_ID="$(cat "$STATE_FILE")"; }
  [ -n "$SBX_ID" ] || die "No sandbox yet. Run: $0 deploy"
}

sandbox_home() {
  sbx 2m sh -c 'printf "SBXHOME=%s\n" "$HOME"' |
    grep -oE 'SBXHOME=[^"\\]+' | head -1 | cut -d= -f2-
}

# --- remote snippets (run inside the sandbox) --------------------------------

read -r -d '' BOOTSTRAP <<'EOS' || true
set -eu
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$PATH"
need() { command -v "$1" >/dev/null 2>&1; }
if ! need git || ! need curl || ! need tar; then
  if need apt-get; then
    if [ "$(id -u)" = 0 ]; then SUDO=
    elif need sudo && sudo -n true 2>/dev/null; then SUDO="sudo -n"
    else echo "Need root to install git/curl" >&2; exit 1; fi
    $SUDO apt-get update -y
    $SUDO apt-get install -y git curl ca-certificates tar xz-utils
  else
    echo "git/curl missing and apt-get is not available" >&2
    echo "Register an image with: daytona image create ubuntu --ref ubuntu:24.04" >&2
    echo "then set DAYTONA_IMAGE=ubuntu" >&2
    exit 1
  fi
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)"
if ! need node || [ "$NODE_MAJOR" != 22 ]; then
  echo "Installing Node 22 into ~/.local/node (no root needed)..."
  case "$(uname -m)" in
    x86_64|amd64) ARCH=x64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
  esac
  INDEX="$(curl -fsSL https://nodejs.org/dist/latest-v22.x/)"
  FILE="$(printf '%s' "$INDEX" | grep -oE "node-v22\.[0-9]+\.[0-9]+-linux-$ARCH\.tar\.gz" | head -1)"
  [ -n "$FILE" ] || { echo "Could not find a Node 22 tarball" >&2; exit 1; }
  mkdir -p "$HOME/.local/node"
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$FILE" |
    tar -xz -C "$HOME/.local/node" --strip-components=1
fi
grep -q '.local/node/bin' "$HOME/.bashrc" 2>/dev/null ||
  echo 'export PATH="$HOME/.local/node/bin:$PATH"' >> "$HOME/.bashrc"
node -v
npm -v
git --version
EOS

read -r -d '' INSTALL <<'EOS' || true
set -eu
export PATH="$HOME/.local/node/bin:$PATH"
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
cd "$HOME/grokbot/app"
npm install --no-audit --no-fund
npm run build
EOS

read -r -d '' START <<'EOS' || true
set -u
export PATH="$HOME/.local/node/bin:$PATH"
mkdir -p "$HOME/grokbot"
cd "$HOME/grokbot/app/server"
if [ -f "$HOME/grokbot/server.pid" ]; then
  kill "$(cat "$HOME/grokbot/server.pid")" 2>/dev/null || true
  sleep 1
fi
setsid nohup node --env-file=../.env dist/index.js > "$HOME/grokbot/server.log" 2>&1 < /dev/null &
echo $! > "$HOME/grokbot/server.pid"
echo "grokbot started (pid $!)"
EOS

# --- steps -------------------------------------------------------------------

sync_repo() {
  log "Syncing $REPO_URL into the sandbox"
  sbx 10m sh -c "set -eu
    mkdir -p \"\$HOME/grokbot\"
    cd \"\$HOME/grokbot\"
    if [ -d app/.git ]; then
      cd app && git pull --ff-only
    else
      git clone '$REPO_URL' app
    fi"
}

build_app() {
  log "Installing npm dependencies and building (this takes a few minutes)"
  sbx 40m sh -c "$INSTALL"
}

resolve_secret() {
  if [ -n "${SESSION_SECRET:-}" ]; then
    printf '%s\n' "$SESSION_SECRET"
    return 0
  fi
  local existing
  existing="$(sbx 2m sh -c 'sed -n "s/^SESSION_SECRET=//p" "$HOME/grokbot/app/.env" 2>/dev/null' |
    grep -oE '[0-9a-fA-F]{32,}' | head -1 || true)"
  if [ -n "$existing" ]; then
    printf '%s\n' "$existing"
  elif command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

build_env_file() {
  local app_url="$1" data_dir="$2" secret="$3"
  cat <<EOF
# Generated by scripts/deploy-daytona.sh on $(date -u +%Y-%m-%dT%H:%M:%SZ)
# Keep this file private. Edit it at ~/grokbot/app/.env in the sandbox.
HOST=0.0.0.0
PORT=$PORT
APP_URL=$app_url
SERVER_URL=$app_url
SESSION_SECRET=$secret
GROKBOT_DATA_DIR=$data_dir
DEV_LOGIN=0
EOF
  if [ -n "${LLM_API_KEY:-}" ]; then printf 'LLM_API_KEY=%s\n' "$LLM_API_KEY"; fi
  if [ -n "${LLM_BASE_URL:-}" ]; then printf 'LLM_BASE_URL=%s\n' "$LLM_BASE_URL"; fi
  if [ -n "${LLM_MODEL:-}" ]; then printf 'LLM_MODEL=%s\n' "$LLM_MODEL"; fi
  if [ -n "${COMPOSIO_API_KEY:-}" ]; then printf 'COMPOSIO_API_KEY=%s\n' "$COMPOSIO_API_KEY"; fi
  if [ -n "${COMPUTER_RUNTIME:-}" ]; then printf 'COMPUTER_RUNTIME=%s\n' "$COMPUTER_RUNTIME"; fi
  return 0
}

expose_port() {
  daytona sandbox port expose "$SBX_ID" "$PORT" --public >/dev/null 2>&1 || true
  local out url
  out="$(daytona sandbox port endpoints "$SBX_ID" 2>/dev/null || true)"
  url="$(printf '%s' "$out" | grep -oE 'https://[^"[:space:]]+' | grep -- "-$PORT-" | head -1 || true)"
  if [ -z "$url" ]; then
    url="$(printf '%s' "$out" | grep -oE 'https://[^"[:space:]]+' | head -1 || true)"
  fi
  if [ -z "$url" ]; then
    out="$(daytona sandbox port preview-url "$SBX_ID" "$PORT" 2>/dev/null || true)"
    url="$(printf '%s' "$out" | grep -oE 'https://[^"[:space:]]+' | head -1 || true)"
  fi
  [ -n "$url" ] ||
    die "Could not get the public URL for port $PORT. Run: daytona sandbox port endpoints $SBX_ID"
  printf '%s\n' "$url"
}

start_server() { sbx 5m sh -c "$START"; }

wait_for_health() {
  local url="$1" i
  for i in $(seq 1 30); do
    if curl -fsS --max-time 5 "$url/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

deploy() {
  ensure_cli
  ensure_login
  ensure_sandbox
  local home
  home="$(sandbox_home)"
  [ -n "$home" ] || die "Could not read \$HOME inside the sandbox"
  log "Sandbox home: $home"
  log "Installing system packages and Node 22"
  sbx 15m sh -c "$BOOTSTRAP"
  sync_repo
  build_app
  log "Exposing port $PORT"
  local url
  url="$(expose_port)"
  local data_dir
  if [ -n "$VOLUME" ]; then data_dir="$VOLUME_MOUNT"; else data_dir="$home/grokbot/data"; fi
  local secret
  secret="$(resolve_secret)"
  log "Writing .env (data dir: $data_dir)"
  sbx 2m sh -c "mkdir -p '$data_dir'"
  build_env_file "$url" "$data_dir" "$secret" |
    daytona sandbox exec "$SBX_ID" -- sh -c 'umask 077; cat > "$HOME/grokbot/app/.env"'
  start_server
  log "Waiting for the server to answer at $url"
  if wait_for_health "$url"; then
    log "Grokbot is up"
  else
    warn "The server has not answered yet. Check it with: $0 logs"
  fi
  cat <<EOF

Grokbot is deployed on Daytona.

  Public URL : $url
  Sandbox    : $SBX_ID  (name: $SANDBOX_NAME)
  Data dir   : $data_dir
  Health     : $url/api/health

Useful commands:
  $0 update    git pull + rebuild + restart
  $0 logs      tail the server log
  $0 status    sandbox and server status
  $0 ssh       open a shell in the sandbox
  $0 stop      stop the sandbox (disk data is kept)
  $0 start     start it again
EOF
}

update() {
  ensure_cli
  ensure_login
  ensure_sandbox
  sync_repo
  build_app
  start_server
  log "Updated. URL: $(expose_port)"
}

restart() {
  ensure_cli
  ensure_login
  require_sandbox
  start_server
}

status() {
  ensure_cli
  require_sandbox
  daytona sandbox get "$SBX_ID" | head -c 3000
  printf '\n'
  sbx 2m sh -c 'echo "server pid: $(cat "$HOME/grokbot/server.pid" 2>/dev/null || echo none)"; echo "--- last log lines ---"; tail -n 5 "$HOME/grokbot/server.log" 2>/dev/null || echo "no log yet"'
}

logs() {
  ensure_cli
  require_sandbox
  sbx 2m sh -c 'tail -n 200 "$HOME/grokbot/server.log" 2>/dev/null || echo "no log yet"'
}

url() {
  ensure_cli
  require_sandbox
  expose_port
}

ssh_cmd() {
  ensure_cli
  require_sandbox
  daytona sandbox ssh "$SBX_ID"
}

stop() {
  ensure_cli
  require_sandbox
  daytona sandbox stop "$SBX_ID"
}

start() {
  ensure_cli
  require_sandbox
  daytona sandbox start "$SBX_ID"
}

destroy() {
  ensure_cli
  require_sandbox
  daytona sandbox delete -y "$SBX_ID"
  rm -f "$STATE_FILE"
  SBX_ID=""
  log "Sandbox deleted"
}

cmd="${1:-deploy}"
case "$cmd" in
  deploy) deploy ;;
  update) update ;;
  restart) restart ;;
  status) status ;;
  logs) logs ;;
  url) url ;;
  ssh) ssh_cmd ;;
  stop) stop ;;
  start) start ;;
  destroy) destroy ;;
  -h|--help|help)
    sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    ;;
  *) die "Unknown command '$cmd'. Try: $0 help" ;;
esac
