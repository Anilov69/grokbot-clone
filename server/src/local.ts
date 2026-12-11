import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.js';

/**
 * Free local computer runtime.
 *
 * Instead of a paid Orgo cloud box, each user gets an X desktop on this machine:
 * Xvfb (the virtual display) + openbox (window manager) + x11vnc (live viewing,
 * reachable only from localhost and relayed by vnc.ts). Tools and bash run against
 * that display, so bots can drive a browser exactly like on Orgo.
 *
 * Host packages needed: xvfb x11vnc openbox xdotool scrot xauth, plus a browser.
 * See docs/local-runtime.md. State lives in data/local/<id>/.
 */

const ROOT = join(env.dataDir, 'local');
const WIDTH = 1280;
const HEIGHT = 800;

interface LocalComputer {
  id: string;
  display: number;
  vncPort: number;
  password: string;
  xvfbPid?: number;
  wmPid?: number;
  vncPid?: number;
}

const cache = new Map<string, LocalComputer>();
/** Displays claimed by this process, so two bots can never get the same one. */
const reserved = new Set<number>();

const dirFor = (id: string) => join(ROOT, id);
const statePath = (id: string) => join(dirFor(id), 'state.json');
const passPath = (id: string) => join(dirFor(id), 'vnc.pass');
const authPath = (id: string) => join(dirFor(id), 'Xauthority');
const workDir = (id: string) => join(dirFor(id), 'work');

/** A file a bot exported from its local desktop, or null if it is not there. */
export function localFilePath(id: string, name: string): string | null {
  if (!/^local-[a-zA-Z0-9_-]+$/.test(id)) return null;
  const n = basename(name);
  const p = join(dirFor(id), 'files', n);
  return existsSync(p) && n === name ? p : null;
}

function load(id: string): LocalComputer | null {
  if (cache.has(id)) return cache.get(id)!;
  try {
    const c = JSON.parse(readFileSync(statePath(id), 'utf8')) as LocalComputer;
    cache.set(id, c);
    return c;
  } catch (e: any) {
    // Only a missing state file means "no computer". Anything else is corruption:
    // log it loudly instead of silently creating a second desktop and leaking the first.
    if (e?.code !== 'ENOENT') console.error(`[local] unreadable state for ${id}:`, e?.message ?? e);
    return null;
  }
}

function save(c: LocalComputer) {
  const dir = dirFor(c.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `state.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  renameSync(tmp, statePath(c.id));
  chmodSync(statePath(c.id), 0o600);
  cache.set(c.id, c);
}

function alive(pid?: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Is this PID still the process we started? PIDs are reused after a reboot, and the
 * state file survives restarts, so `kill(pid, 0)` alone is not enough.
 */
function owns(pid: number | undefined, name: string): boolean {
  if (!alive(pid)) return false;
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(name);
  } catch {
    return true; // no /proc (non-Linux): fall back to the liveness check
  }
}

function allocDisplay(): number {
  for (let n = 40; n < 200; n++) {
    if (reserved.has(n) || existsSync(`/tmp/.X${n}-lock`)) continue;
    reserved.add(n);
    return n;
  }
  throw new Error('No free X display on this machine');
}

/** A minimal environment for the desktop and bot shells: no server secrets. */
function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = {};
  for (const k of ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR']) if (process.env[k]) e[k] = process.env[k];
  return { ...e, ...extra };
}

function spawnDetached(cmd: string, args: string[], extraEnv: Record<string, string> = {}): Promise<number> {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', env: childEnv(extraEnv) });
    // Without this, a missing binary is an uncaught 'error' event that kills the server.
    const onError = (e: Error) => rej(new Error(`could not start ${cmd}: ${e.message}`));
    p.once('error', onError);
    p.once('spawn', () => {
      p.off('error', onError);
      p.unref();
      res(p.pid!);
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One lock per computer so concurrent callers cannot start the desktop twice. */
const locks = new Map<string, Promise<void>>();
async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  while (locks.has(id)) await locks.get(id)!.catch(() => {});
  let release!: () => void;
  const p = new Promise<void>((r) => (release = r));
  locks.set(id, p);
  try {
    return await fn();
  } finally {
    locks.delete(id);
    release();
  }
}

async function ensureXauth(c: LocalComputer): Promise<void> {
  if (existsSync(authPath(c.id))) return;
  const cookie = randomBytes(16).toString('hex');
  await new Promise<void>((res, rej) =>
    execFile('xauth', ['-f', authPath(c.id), 'add', `:${c.display}`, '.', cookie], (e) => (e ? rej(e) : res())),
  );
  chmodSync(authPath(c.id), 0o600);
}

function startDesktop(c: LocalComputer): Promise<void> {
  return withLock(c.id, () => startDesktopLocked(c));
}

async function startDesktopLocked(c: LocalComputer): Promise<void> {
  mkdirSync(dirFor(c.id), { recursive: true, mode: 0o700 });
  mkdirSync(workDir(c.id), { recursive: true });

  if (!owns(c.xvfbPid, 'Xvfb')) {
    c.xvfbPid = undefined;
    // The stored display may have been taken while we were down: move to a free one.
    if (existsSync(`/tmp/.X${c.display}-lock`)) {
      reserved.delete(c.display);
      c.display = allocDisplay();
      c.vncPort = 5900 + c.display;
      rmSync(authPath(c.id), { force: true });
    }
    await ensureXauth(c);
    c.xvfbPid = await spawnDetached('Xvfb', [
      `:${c.display}`,
      '-screen', '0', `${WIDTH}x${HEIGHT}x24`,
      '-auth', authPath(c.id),
      '-noreset', '+extension', 'RANDR', '-nolisten', 'tcp',
    ]);
    for (let i = 0; i < 40 && !existsSync(`/tmp/.X11-unix/X${c.display}`); i++) await sleep(150);
    await sleep(100);
    if (!alive(c.xvfbPid)) {
      reserved.delete(c.display);
      throw new Error(`Xvfb failed to start on display :${c.display}`);
    }
  }

  const DISPLAY = `:${c.display}`;
  const XAUTHORITY = authPath(c.id);

  if (!owns(c.wmPid, 'openbox')) {
    c.wmPid = undefined;
    c.wmPid = await spawnDetached('openbox', ['--sm-disable'], { DISPLAY, XAUTHORITY });
  }

  if (!owns(c.vncPid, 'x11vnc')) {
    c.vncPid = undefined;
    if (!existsSync(passPath(c.id))) {
      await new Promise<void>((res, rej) =>
        execFile('x11vnc', ['-storepasswd', c.password, passPath(c.id)], (e) => (e ? rej(e) : res())),
      );
      chmodSync(passPath(c.id), 0o600);
    }
    c.vncPid = await spawnDetached('x11vnc', [
      '-display', DISPLAY, '-auth', XAUTHORITY,
      '-forever', '-shared', '-localhost', '-rfbport', String(c.vncPort),
      '-rfbauth', passPath(c.id), '-xkb', '-ncache', '0', '-noxdamage',
    ]);
    // Wait for the port, then make sure it is still *our* x11vnc that owns it.
    let open = false;
    for (let i = 0; i < 30 && !open; i++) {
      await sleep(150);
      open = await new Promise<boolean>((res) => {
        const s = spawn('bash', ['-c', `exec 3<>/dev/tcp/127.0.0.1/${c.vncPort}`], { stdio: 'ignore' });
        s.on('exit', (code) => res(code === 0));
        s.on('error', () => res(false));
      });
    }
    if (!owns(c.vncPid, 'x11vnc') || !open) {
      killGroup(c.vncPid, 'x11vnc');
      c.vncPid = undefined;
      throw new Error(`x11vnc did not start on port ${c.vncPort} (is it in use?)`);
    }
  }
  save(c);
}

/** Stop a process and its whole process group (they were spawned detached). */
function killGroup(pid: number | undefined, name: string) {
  if (!pid || !owns(pid, name)) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  }
}

function slug(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60);
}

function createState(key: string): LocalComputer {
  const id = `local-${slug(key)}`;
  const existing = load(id);
  if (existing) return existing;
  const display = allocDisplay();
  const c: LocalComputer = { id, display, vncPort: 5900 + display, password: randomBytes(6).toString('hex') };
  save(c);
  return c;
}

async function ensureDesktop(id: string): Promise<LocalComputer> {
  const c = load(id) ?? createState(id);
  await startDesktop(c);
  return c;
}

async function stopDesktop(id: string): Promise<void> {
  const c = load(id);
  if (!c) return;
  killGroup(c.vncPid, 'x11vnc');
  killGroup(c.wmPid, 'openbox');
  killGroup(c.xvfbPid, 'Xvfb');
  reserved.delete(c.display);
  cache.delete(id);
  rmSync(dirFor(id), { recursive: true, force: true });
}

/** Run a command on the user's desktop display. */
function run(id: string, cmd: string, args: string[], opts: { timeoutMs?: number; cwd?: string } = {}): Promise<{ code: number; out: string }> {
  const c = load(id);
  if (!c) return Promise.reject(new Error(`unknown local computer ${id}`));
  return new Promise((res, rej) => {
    execFile(
      cmd,
      args,
      {
        timeout: opts.timeoutMs ?? 30_000,
        maxBuffer: 20 * 1024 * 1024,
        cwd: opts.cwd ?? workDir(id),
        killSignal: 'SIGKILL',
        env: childEnv({ DISPLAY: `:${c.display}`, XAUTHORITY: authPath(id) }),
      },
      (err, stdout, stderr) => {
        const out = `${stdout ?? ''}${stderr ?? ''}`;
        if (err && (err as any).killed) return rej(new Error(`timed out after ${opts.timeoutMs ?? 30_000}ms`));
        res({ code: err ? ((err as any).code ?? 1) : 0, out });
      },
    );
  });
}

const BUTTON: Record<string, number> = { left: 1, middle: 2, right: 3 };

export const localRuntime = {
  workspaces: async () => [{ id: 'local', name: 'Local' }],

  createComputer: async (name: string, idempotencyKey: string) => {
    const c = await ensureDesktop(createState(idempotencyKey).id);
    return { id: c.id, status: 'running', name };
  },

  getComputer: async (id: string) => {
    const c = load(id);
    const status = c && owns(c.xvfbPid, 'Xvfb') ? (owns(c.vncPid, 'x11vnc') ? 'running' : 'suspended') : 'stopped';
    return { id, status, name: id };
  },

  start: async (id: string) => {
    await ensureDesktop(id);
    return {};
  },

  resume: async (id: string) => {
    await ensureDesktop(id);
    return {};
  },

  /** Keep the desktop but stop the viewer; it restarts on next use. */
  suspend: async (id: string) => {
    const c = load(id);
    if (c) {
      killGroup(c.vncPid, 'x11vnc');
      c.vncPid = undefined;
      save(c);
    }
    return {};
  },

  vncPassword: async (id: string) => {
    const c = await ensureDesktop(id);
    return { password: c.password, desktop_api_token: '' };
  },

  /** Extra capability (not part of the Orgo API): the local RFB port for vnc.ts. */
  vncPort: async (id: string) => (await ensureDesktop(id)).vncPort,

  listScreens: async (id: string) => {
    const c = load(id);
    return [{ id: 'default', display: String(c?.display ?? 0), width: WIDTH, height: HEIGHT, default: true }];
  },
  createScreen: async (id: string) => ({ id: 'default', display: String(load(id)?.display ?? 0), width: WIDTH, height: HEIGHT, default: true }),
  getScreen: async (id: string) => ({ id: 'default', display: String(load(id)?.display ?? 0), width: WIDTH, height: HEIGHT, default: true }),
  deleteScreen: async (id: string) => {
    await stopDesktop(id);
    return {};
  },

  screenshot: async (id: string) => {
    const out = join(dirFor(id), `shot-${randomBytes(4).toString('hex')}.png`);
    mkdirSync(dirFor(id), { recursive: true, mode: 0o700 });
    try {
      await run(id, 'scrot', ['-o', '-z', out], { timeoutMs: 15_000 });
      const b64 = readFileSync(out).toString('base64');
      return { image: b64, mime_type: 'image/png', width: WIDTH, height: HEIGHT };
    } finally {
      rmSync(out, { force: true });
    }
  },

  move: async (id: string, _screen: string | undefined, b: { x: number; y: number }) => {
    await run(id, 'xdotool', ['mousemove', String(Math.round(b.x)), String(Math.round(b.y))]);
    return {};
  },

  click: async (id: string, _screen: string | undefined, b: { x: number; y: number; button?: string; double?: boolean }) => {
    const args = ['mousemove', String(Math.round(b.x)), String(Math.round(b.y)), 'click'];
    if (b.double) args.push('--repeat', '2');
    args.push(String(BUTTON[b.button ?? 'left'] ?? 1));
    await run(id, 'xdotool', args);
    return {};
  },

  drag: async (id: string, _screen: string | undefined, b: { start_x: number; start_y: number; end_x: number; end_y: number }) => {
    await run(id, 'xdotool', [
      'mousemove', String(Math.round(b.start_x)), String(Math.round(b.start_y)),
      'mousedown', '1',
      'mousemove', String(Math.round(b.end_x)), String(Math.round(b.end_y)),
      'mouseup', '1',
    ]);
    return {};
  },

  type: async (id: string, _screen: string | undefined, text: string) => {
    await run(id, 'xdotool', ['type', '--delay', '12', '--', text], { timeoutMs: 60_000 });
    return {};
  },

  key: async (id: string, _screen: string | undefined, key: string) => {
    await run(id, 'xdotool', ['key', '--clearmodifiers', key]);
    return {};
  },

  scroll: async (id: string, _screen: string | undefined, b: { x: number; y: number; direction: 'up' | 'down'; amount: number }) => {
    await run(id, 'xdotool', ['mousemove', String(Math.round(b.x)), String(Math.round(b.y)), 'click', '--repeat', String(b.amount), b.direction === 'up' ? '4' : '5']);
    return {};
  },

  bash: async (id: string, _screen: string | undefined, command: string, timeout = 120) => {
    mkdirSync(workDir(id), { recursive: true });
    try {
      const r = await run(id, 'bash', ['-lc', command], { timeoutMs: (timeout + 2) * 1000 });
      return { success: r.code === 0, output: r.out, exit_code: r.code };
    } catch (e: any) {
      return { success: false, output: String(e?.message ?? e), exit_code: 124 };
    }
  },

  /** Copy a file into the user's files dir; the download route serves it from there. */
  exportFile: async (id: string, path: string) => {
    const c = load(id);
    if (!c) throw new Error(`unknown local computer ${id}`);
    const src = resolve(path);
    const dest = join(dirFor(id), 'files');
    mkdirSync(dest, { recursive: true, mode: 0o700 });
    const name = basename(src) || 'file';
    const target = join(dest, name);
    // No shell: the path is user-supplied and bash would expand $() and backticks.
    copyFileSync(src, target);
    return { file: { id: name, url: `/api/local-files/${encodeURIComponent(id)}/${encodeURIComponent(name)}`, filename: name } };
  },
};

/** Stop every tracked desktop; the server calls this on SIGTERM/SIGINT. */
export async function shutdownAll(): Promise<void> {
  for (const id of [...cache.keys()]) {
    try { await stopDesktop(id); } catch { /* best effort */ }
  }
}
