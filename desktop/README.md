# Grokbot desktop app

A native window that runs the Grokbot server for you. It is a thin host, not a
second implementation: the same server and web UI that you would run on a VPS
run as a child process here, and the window points at `http://127.0.0.1:<port>`.

## What it does

- Starts the server on first launch and stops it when you quit.
- Keeps your data in the OS app-data folder (nothing is written inside the app):
  - Windows: `%APPDATA%\Grokbot`
  - macOS: `~/Library/Application Support/Grokbot`
  - Linux: `~/.config/Grokbot`
- Generates and stores a `SESSION_SECRET` on first run (`config.json`, mode 0600).
- Lives in the tray: closing the window keeps routines running; quit from the tray.
- Copies the server address from the tray so the Android app can connect over LAN.

## Run it (development)

```bash
npm install
npm run desktop:dev
```

That builds the web UI and server, then opens the Electron window. The first run
may take a while because Electron downloads its runtime.

## Build the server first

The desktop host expects `server/dist/index.js` and `web/dist/` to exist:

```bash
npm run build
```

## Packaging

Installers (NSIS for Windows, DMG for macOS, AppImage/deb for Linux) are the next
step: `electron-builder` with the server tree in `extraResources`. Until then,
`npm run desktop:dev` launches the real app.

## Platform notes

- The free local computer runtime (Xvfb/X11) is Linux-only. On Windows and macOS
  set `computerRuntime` to `orgo` in `config.json` (needs `ORGO_API_KEY`), or leave
  computer features unused.
- The Android app still connects to this desktop's LAN address (shown in the tray).
