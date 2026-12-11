import { app } from 'electron';
import { fork, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { loadConfig, paths } from './config.js';

/**
 * Runs the Grokbot server as a child Node process.
 *
 * Electron's own binary is Node when ELECTRON_RUN_AS_NODE is set, so the same
 * server build runs unchanged; the window just points at its localhost URL.
 */
let child: ChildProcess | null = null;
let serverUrl: string | null = null;

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

async function pickPort(start: number): Promise<number> {
  for (let p = start; p < start + 20; p++) if (await portFree(p)) return p;
  throw new Error(`No free port between ${start} and ${start + 19}`);
}

async function waitForHealth(url: string, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

/** Locate the built server entry: repo layout in dev, extraResources when packaged. */
function serverEntry(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'grokbot', 'server', 'dist', 'index.js')
    : join(app.getAppPath(), '..', '..', 'server', 'dist', 'index.js');
}

export async function startServer(): Promise<string> {
  const cfg = loadConfig();
  const port = await pickPort(cfg.port);
  const url = `http://127.0.0.1:${port}`;
  mkdirSync(paths.logs, { recursive: true });
  const log = createWriteStream(join(paths.logs, 'server.log'), { flags: 'a' });

  child = fork(serverEntry(), [], {
    execPath: process.execPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(port),
      HOST: '0.0.0.0',
      SESSION_SECRET: cfg.sessionSecret,
      GROKBOT_DATA_DIR: paths.dataDir,
      COMPUTER_RUNTIME: cfg.computerRuntime,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);
  child.once('exit', (code) => {
    console.log(`[desktop] server exited (${code})`);
    child = null;
  });

  if (!(await waitForHealth(url, 30_000))) {
    throw new Error(`Server did not become healthy. See ${join(paths.logs, 'server.log')}`);
  }
  serverUrl = url;
  return url;
}

export function stopServer(): void {
  if (!child) return;
  const proc = child;
  child = null;
  proc.kill('SIGTERM');
  // Escalate if the server (and its detached desktops) ignore the polite signal.
  setTimeout(() => {
    try {
      proc.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  }, 5_000).unref();
}

export function currentServerUrl(): string | null {
  return serverUrl;
}
