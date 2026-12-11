import { app } from 'electron';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Per-user configuration and data paths.
 *
 * Everything lives under Electron's userData directory so the app never writes
 * inside its own bundle (read-only on Windows/macOS) and each user has one place
 * to back up or delete.
 */
export interface DesktopConfig {
  /** Preferred HTTP port; the server moves to the next free one if busy. */
  port: number;
  /** Signs session cookies. Generated once on first run. */
  sessionSecret: string;
  /** 'local' runs a free X desktop (Linux only); 'orgo' needs ORGO_API_KEY. */
  computerRuntime: 'local' | 'orgo';
}

const userData = app.getPath('userData');

export const paths = {
  userData,
  dataDir: join(userData, 'data'),
  config: join(userData, 'config.json'),
  logs: join(userData, 'logs'),
};

export function ensureDirs(): void {
  for (const dir of [paths.userData, paths.dataDir, paths.logs]) mkdirSync(dir, { recursive: true });
}

function defaults(): DesktopConfig {
  return {
    port: 8787,
    sessionSecret: randomBytes(32).toString('hex'),
    computerRuntime: process.platform === 'linux' ? 'local' : 'orgo',
  };
}

export function loadConfig(): DesktopConfig {
  ensureDirs();
  if (existsSync(paths.config)) {
    try {
      const saved = JSON.parse(readFileSync(paths.config, 'utf8')) as Partial<DesktopConfig>;
      if (saved.sessionSecret) return { ...defaults(), ...saved };
    } catch {
      // Corrupt config: fall through and rewrite it.
    }
  }
  const cfg = defaults();
  writeFileSync(paths.config, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return cfg;
}
