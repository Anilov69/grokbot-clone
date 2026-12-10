# Local computer runtime (free)

By default the bots' computers come from [Orgo](https://orgo.ai), a paid cloud service.
`COMPUTER_RUNTIME=local` replaces it with a desktop that runs on your own machine for free:
Xvfb (the virtual display), openbox (window manager) and x11vnc (live viewing).

## Install

On Ubuntu / Debian:

```bash
sudo apt update
sudo apt install -y xvfb x11vnc openbox xdotool scrot imagemagick chromium xauth
```

(`chromium` is optional but lets bots browse. Any Chromium/Firefox build works.)

## Configure

In `.env`:

```bash
COMPUTER_RUNTIME=local
```

You can leave `ORGO_API_KEY` empty. Restart the server after changing it.

Optional paths (default to the root layout used on the reference VPS, so set them
if you run the server as a normal user):

```bash
GROKBOT_FILES_DIR=/home/me/grokbot/files
GROKBOT_PROFILES_DIR=/home/me/grokbot/profiles
```

## How it behaves

- Each user gets one X display (`:40`, `:41`, …) and one shared desktop for all their bots.
- The live screen in the app is relayed through the server; x11vnc listens on
  `127.0.0.1` only and is protected by a per-desktop random password.
- Commands a bot runs with its terminal tool execute as the user running the
  server, in `data/local/<computer>/work`. This is not a sandbox: only run
  bots you trust on a machine you are happy to give them.
- State (display number, VNC password, files) lives in `data/local/<computer>/`,
  readable only by the server user. The reset button stops the desktop and
  removes that folder; exported files go to its `files/`.
