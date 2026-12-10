import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Minimal MCP (Model Context Protocol) client over stdio, with no extra dependency.
 *
 * Configure servers in data/mcp.json (or MCP_CONFIG=/path/to/file):
 *
 *   { "servers": { "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] } } }
 *
 * Their tools appear to the agent as mcp__<server>__<tool>.
 */

interface ServerCfg {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  disabled?: boolean;
}

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

const CONFIG_PATH = process.env.MCP_CONFIG ?? join(dirname(fileURLToPath(import.meta.url)), '../../data/mcp.json');
const REQUEST_TIMEOUT = 60_000;

function loadConfig(): Record<string, ServerCfg> {
  try {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
    const servers = (raw?.servers ?? raw) as Record<string, ServerCfg>;
    const out: Record<string, ServerCfg> = {};
    for (const [name, cfg] of Object.entries(servers ?? {})) {
      if (!cfg?.command || cfg.disabled) continue;
      out[name] = cfg;
    }
    return out;
  } catch (e: any) {
    if (e?.code !== 'ENOENT') console.error('[mcp] bad config:', e?.message ?? e);
    return {};
  }
}

class McpClient {
  private child?: ChildProcessWithoutNullStreams;
  private buf = '';
  private nextId = 0;
  private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; timer: NodeJS.Timeout }>();
  tools: McpTool[] = [];

  constructor(readonly name: string, private cfg: ServerCfg) {}

  async connect(): Promise<void> {
    if (this.child) return;
    const child = spawn(this.cfg.command, this.cfg.args ?? [], {
      cwd: this.cfg.cwd,
      env: { ...process.env, ...this.cfg.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => this.onData(d));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => console.error(`[mcp:${this.name}] ${d.trimEnd()}`));
    child.on('close', () => this.onClose());
    child.on('error', (e) => this.onClose(new Error(`could not start ${this.cfg.command}: ${e.message}`)));
    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'grokbot', version: '1.0.0' },
    });
    this.notify('notifications/initialized', {});
    const r = await this.request('tools/list', {});
    this.tools = Array.isArray(r?.tools) ? r.tools : [];
  }

  async callTool(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
    await this.connect();
    const r = await this.request('tools/call', { name, arguments: args ?? {} });
    const text = (r?.content ?? [])
      .map((c: any) => (c?.type === 'text' ? c.text : `[${c?.type ?? 'content'}]`))
      .join('\n');
    return { text: text || JSON.stringify(r ?? null), isError: !!r?.isError };
  }

  close() {
    this.child?.stdin.end();
    this.child?.kill();
    this.child = undefined;
    this.tools = [];
  }

  private send(msg: unknown) {
    if (!this.child) throw new Error(`MCP server ${this.name} is not running`);
    this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  private notify(method: string, params: unknown) {
    this.send({ jsonrpc: '2.0', method, params });
  }

  private request(method: string, params: unknown): Promise<any> {
    const id = ++this.nextId;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) rej(new Error(`MCP ${method} timed out`));
      }, REQUEST_TIMEOUT);
      this.pending.set(id, { res, rej, timer });
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        rej(e);
      }
    });
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        console.error(`[mcp:${this.name}] non-JSON output: ${line.slice(0, 200)}`);
        continue;
      }
      const p = msg?.id != null ? this.pending.get(msg.id) : undefined;
      if (!p) continue;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.rej(new Error(msg.error.message ?? JSON.stringify(msg.error)));
      else p.res(msg.result);
    }
  }

  private onClose(err?: Error) {
    this.child = undefined;
    this.tools = [];
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.rej(err ?? new Error(`MCP server ${this.name} closed`));
      this.pending.delete(id);
    }
  }
}

const clients = new Map<string, McpClient>();

async function ready(): Promise<McpClient[]> {
  const cfg = loadConfig();
  for (const [name, c] of [...clients]) {
    if (!cfg[name]) {
      c.close();
      clients.delete(name);
    }
  }
  for (const [name, c] of Object.entries(cfg)) if (!clients.has(name)) clients.set(name, new McpClient(name, c));
  await Promise.all([...clients.values()].map((c) => c.connect().catch((e) => console.error(`[mcp:${c.name}]`, e?.message ?? e))));
  return [...clients.values()];
}

const toolName = (server: string, tool: string) =>
  `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '-')}__${tool.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

/** Function schemas for every tool of every configured MCP server. */
export async function mcpSchemas(): Promise<any[]> {
  const cs = await ready();
  return cs.flatMap((c) =>
    c.tools.map((t) => ({
      type: 'function',
      name: toolName(c.name, t.name),
      description: t.description ?? `MCP tool ${t.name} from ${c.name}`,
      parameters: t.inputSchema ?? { type: 'object', properties: {} },
    })),
  );
}

export function isMcpTool(name: string): boolean {
  return name.startsWith('mcp__');
}

/** Run an mcp__<server>__<tool> call. Errors come back as tool output, not throws. */
export async function runMcpTool(name: string, args: unknown): Promise<{ output: string; summary: string }> {
  const [, server, ...rest] = name.split('__');
  const tool = rest.join('__');
  const cs = await ready();
  const c = cs.find((x) => x.name === server);
  if (!c) return { output: `Unknown MCP server "${server}". It may be disabled or removed from data/mcp.json.`, summary: 'failed' };
  try {
    const r = await c.callTool(tool, args);
    return { output: r.text.slice(0, 60_000), summary: r.isError ? 'failed' : 'done' };
  } catch (e: any) {
    return { output: `MCP error: ${e?.message ?? e}`, summary: 'failed' };
  }
}

/** Status for config screens: configured servers and the tools they expose. */
export async function mcpStatus(): Promise<{ servers: { name: string; tools: string[] }[] }> {
  const cs = await ready();
  return { servers: cs.map((c) => ({ name: c.name, tools: c.tools.map((t) => t.name) })) };
}
