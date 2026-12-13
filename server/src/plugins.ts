import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { db, now } from './db.js';

/**
 * Local plugin system.
 *
 * A plugin is a folder under `plugins/` (or GROKBOT_PLUGINS_DIR) with a
 * `plugin.json` manifest and a JavaScript entry module:
 *
 *   plugins/weather/plugin.json   { "name": "weather", "title": "Weather", "main": "index.js" }
 *   plugins/weather/index.js     export const tools = [{ name, description, parameters, run }]
 *
 * Plugin tools reach the model as `plugin__<plugin>__<tool>`, the same
 * namespacing idea as MCP's `mcp__<server>__<tool>`, and run in the server
 * process: only install plugins you trust. Each plugin is loaded in isolation,
 * so one broken plugin never takes the server down.
 */

export interface PluginToolCtx {
  userId: string;
  botId: string;
}

export interface PluginTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** Shown in the chat while the tool runs. */
  label?: string;
  /** When true, the user must approve each call (like a write action on a connected app). */
  needsApproval?: boolean;
  run: (args: any, ctx: PluginToolCtx) => Promise<{ output: string | any[]; summary?: string } | string>;
}

interface LoadedPlugin {
  name: string;
  title: string;
  description: string;
  version: string;
  tools: Map<string, PluginTool>;
  error?: string;
  deactivate?: () => void | Promise<void>;
}

const here = dirname(fileURLToPath(import.meta.url));
/** Repo root in both layouts: server/src/<this file> (dev) and server/dist/<this file> (build). */
const pluginsDir = process.env.GROKBOT_PLUGINS_DIR ?? join(here, '../..', 'plugins');

db.exec(`CREATE TABLE IF NOT EXISTS plugins (
  name TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  config TEXT,
  updated_at INTEGER NOT NULL
)`);

let loaded: Map<string, LoadedPlugin> | null = null;
/** Namespaced tool name → label, filled when schemas are built, read by the sync activity lookup. */
const labels = new Map<string, string>();

function enabledNames(): Set<string> {
  const rows = db.prepare('SELECT name, enabled FROM plugins').all() as { name: string; enabled: number }[];
  return new Set(rows.filter((r) => r.enabled).map((r) => r.name));
}

/** Enabled state defaults to on for a plugin that has never been seen. */
function isEnabled(name: string): boolean {
  const row = db.prepare('SELECT enabled FROM plugins WHERE name=?').get(name) as any;
  return row ? !!row.enabled : true;
}

function validTool(t: any): t is PluginTool {
  return (
    t && typeof t.name === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(t.name) &&
    typeof t.description === 'string' && typeof t.run === 'function' &&
    t.parameters && typeof t.parameters === 'object' && (t.parameters as any).type === 'object'
  );
}

async function loadOne(name: string): Promise<LoadedPlugin | null> {
  const dir = join(pluginsDir, name);
  const manifestPath = join(dir, 'plugin.json');
  const base: LoadedPlugin = { name, title: name, description: '', version: '0.0.0', tools: new Map() };
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    base.title = String(manifest.title ?? name);
    base.description = String(manifest.description ?? '');
    base.version = String(manifest.version ?? '0.0.0');
    const entry = join(dir, String(manifest.main ?? 'index.js'));
    if (!existsSync(entry)) throw new Error(`entry ${manifest.main ?? 'index.js'} not found`);
    const mod = await import(`${pathToFileURL(entry).href}?v=${Date.now()}`);
    if (typeof mod.deactivate === 'function') base.deactivate = mod.deactivate;
    const tools: any[] = Array.isArray(mod.tools) ? mod.tools : [];
    for (const t of tools) {
      if (!validTool(t)) {
        console.warn(`[plugins] ${name}: skipping invalid tool ${t?.name ?? '(unnamed)'}`);
        continue;
      }
      base.tools.set(t.name, t);
    }
  } catch (e: any) {
    base.error = String(e?.message ?? e);
    console.warn(`[plugins] ${name} failed to load: ${base.error}`);
  }
  return base;
}

async function ensureLoaded(): Promise<Map<string, LoadedPlugin>> {
  if (loaded) return loaded;
  const map = new Map<string, LoadedPlugin>();
  if (existsSync(pluginsDir)) {
    for (const d of readdirSync(pluginsDir, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'node_modules') continue;
      const p = await loadOne(d.name);
      if (p) map.set(p.name, p);
    }
  }
  loaded = map;
  console.log(`[plugins] loaded ${map.size} plugin(s) from ${pluginsDir}`);
  return map;
}

/** Re-read the plugins folder on disk (new/changed plugins) and drop the old modules. */
export async function rescanPlugins(): Promise<void> {
  if (loaded) {
    for (const p of loaded.values()) {
      try {
        await p.deactivate?.();
      } catch (e) {
        console.warn(`[plugins] ${p.name} deactivate failed`, e);
      }
    }
  }
  loaded = null;
  await ensureLoaded();
}

export async function pluginStatus() {
  const map = await ensureLoaded();
  return [...map.values()].map((p) => ({
    name: p.name,
    title: p.title,
    description: p.description,
    version: p.version,
    enabled: isEnabled(p.name),
    error: p.error,
    tools: [...p.tools.values()].map((t) => ({ name: t.name, description: t.description, needsApproval: !!t.needsApproval })),
  }));
}

export async function setPluginEnabled(name: string, enabled: boolean): Promise<boolean> {
  const map = await ensureLoaded();
  if (!map.has(name)) return false;
  db.prepare('INSERT INTO plugins(name,enabled,updated_at) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at')
    .run(name, enabled ? 1 : 0, now());
  return true;
}

/** Tool schemas for every tool of every enabled plugin. */
export async function pluginSchemas(): Promise<any[]> {
  const map = await ensureLoaded();
  const out: any[] = [];
  for (const p of map.values()) {
    if (!isEnabled(p.name)) continue;
    for (const t of p.tools.values()) {
      out.push({ type: 'function', name: toolName(p.name, t.name), description: `[${p.title}] ${t.description}`, parameters: t.parameters });
      labels.set(toolName(p.name, t.name), t.label ?? 'Running a plugin');
    }
  }
  return out;
}

function toolName(plugin: string, tool: string) {
  return `plugin__${plugin}__${tool}`;
}

export function isPluginTool(name: string): boolean {
  return name.startsWith('plugin__');
}

function parse(name: string): { plugin: string; tool: string } | null {
  const [, plugin, tool] = name.split('__');
  return plugin && tool ? { plugin, tool } : null;
}

/** Approval policy for a plugin tool: ask only when the plugin says the action writes. */
export async function pluginPolicy(name: string): Promise<'allow' | 'ask'> {
  const p = parse(name);
  if (!p) return 'allow';
  const map = await ensureLoaded();
  const t = map.get(p.plugin)?.tools.get(p.tool);
  return t?.needsApproval ? 'ask' : 'allow';
}

/** Sync label lookup for the chat activity line. */
export function pluginActivity(name: string): string {
  return labels.get(name) ?? 'Running a plugin';
}

export async function runPluginTool(name: string, args: any, ctx: PluginToolCtx): Promise<{ output: string | any[]; summary?: string }> {
  const p = parse(name);
  if (!p) return { output: 'Unknown plugin tool.' };
  const map = await ensureLoaded();
  const plugin = map.get(p.plugin);
  if (!plugin || !isEnabled(p.plugin)) return { output: `Plugin "${p.plugin}" is not available.` };
  const t = plugin.tools.get(p.tool);
  if (!t) return { output: `Unknown tool "${p.tool}" in plugin "${p.plugin}".` };
  const r = await t.run(args, ctx);
  return typeof r === 'string' ? { output: r } : r;
}
