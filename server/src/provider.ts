/**
 * Per-user model provider settings, with the API key encrypted at rest.
 *
 * Deployments can keep configuring the provider with LLM_* env vars; a signed-in
 * user can override them from Settings > Model & provider. The active config is
 * carried through AsyncLocalStorage, so every bot job (turns, memory, routines)
 * automatically uses the right user's provider without threading it through
 * every call site.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import OpenAI from 'openai';
import { db, now } from './db.js';
import { env } from './env.js';

export type ProviderApi = 'responses' | 'chat' | 'auto';
export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  api: ProviderApi;
  /** Where the active values came from. `custom-error` means a saved setting exists but cannot be read. */
  source: 'env' | 'custom' | 'custom-error';
  /** Set when source is `custom-error`. */
  error?: string;
}

db.exec(`
CREATE TABLE IF NOT EXISTS provider_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  api TEXT NOT NULL DEFAULT 'auto',
  api_key_enc TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);`);

// ---------- secret storage ----------

// HKDF-SHA256 with a fixed context string: unlike a bare SHA-256, it stays
// sound even when SESSION_SECRET is not a uniformly random 32-byte value.
const encKey = Buffer.from(
  crypto.hkdfSync('sha256', Buffer.from(env.sessionSecret), Buffer.alloc(0), Buffer.from('grokbot-provider-key-v2'), 32),
);

// The user id is authenticated as AAD, so a row copied to another user's id
// fails to decrypt instead of silently opening under the wrong account.
function encrypt(userId: string, plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  c.setAAD(Buffer.from(userId, 'utf8'));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v2', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

function decrypt(userId: string, stored: string): string {
  const [v, iv, tag, ct] = stored.split(':');
  if (v !== 'v2' || !iv || !tag || !ct) throw new Error('stored key is unreadable');
  const d = crypto.createDecipheriv('aes-256-gcm', encKey, Buffer.from(iv, 'base64'));
  d.setAAD(Buffer.from(userId, 'utf8'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

const hint = (key: string) => (key ? (key.length > 4 ? `…${key.slice(-4)}` : '…') : null);

// ---------- validation ----------

const isLoopbackHost = (host: string) =>
  host === 'localhost' || host === '::1' || host === '[::1]' || /^127\./.test(host);

const isPrivateHostname = (host: string) =>
  host.endsWith('.local') || host.endsWith('.localhost') ||
  /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);

/** True for any IPv4/IPv6 address that is loopback, private, link-local, or metadata. */
export function isPrivateAddress(ip: string): boolean {
  const addr = ip.replace(/^\[|\]$/g, '');
  if (net.isIPv4(addr)) {
    const [a, b] = addr.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224;
  }
  if (net.isIPv6(addr)) {
    const v = addr.toLowerCase();
    if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') ||
      v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
  }
  return false;
}

/** Returns a cleaned base URL, or null when it is not a usable OpenAI-compatible endpoint. */
export function normalizeBaseUrl(raw: unknown): string | null {
  let u: URL;
  try { u = new URL(String(raw ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (u.toString().length > 2048) return null;
  // Plain http carries the key in clear text, so only a provider on the same
  // machine or LAN is allowed (e.g. Ollama); LAN hosts need the operator flag.
  if (u.protocol === 'http:' && !isLoopbackHost(u.hostname) && !isPrivateHostname(u.hostname)) return null;
  if (u.protocol === 'http:' && !isLoopbackHost(u.hostname) && !env.llmAllowPrivateProviderUrls) return null;
  u.search = '';
  u.hash = '';
  return u.toString().replace(/\/+$/, '');
}

export function normalizeApi(raw: unknown): ProviderApi {
  return raw === 'chat' || raw === 'responses' || raw === 'auto' ? raw : 'auto';
}

/**
 * Refuse to connect to internal addresses unless the operator allowed them.
 * Resolved at request time (not just save time) so DNS rebinding cannot slip past.
 */
export async function assertAllowedUrl(raw: string): Promise<void> {
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  if (net.isIP(host)) addresses = [host];
  else {
    try { addresses = (await dns.lookup(host, { all: true })).map((a) => a.address); }
    catch { throw new Error(`Could not resolve provider host ${host}.`); }
  }
  for (const ip of addresses) {
    if (!isPrivateAddress(ip)) continue;
    const loopback = ip === '::1' || ip.startsWith('127.');
    if (loopback && env.llmAllowLocalProvider) continue;
    if (env.llmAllowPrivateProviderUrls) continue;
    throw new Error(
      `Refusing to connect to a private address (${ip}). ` +
      'Set LLM_ALLOW_PRIVATE_PROVIDER_URLS=1 to allow a provider on your LAN.',
    );
  }
}

/** fetch that checks the target address on every request and never follows redirects. */
const safeFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  await assertAllowedUrl(url);
  const res = await fetch(input, { ...(init as RequestInit), redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) throw new Error('Provider redirects are not allowed.');
  return res;
};

// ---------- config resolution ----------

const envConfig = (): ProviderConfig => ({
  baseUrl: env.llmBaseUrl,
  apiKey: env.llmApiKey,
  model: env.llmModel,
  api: env.llmApi,
  source: 'env',
});

export function providerForUser(userId: string | undefined): ProviderConfig {
  if (!userId) return envConfig();
  const row = db.prepare('SELECT * FROM provider_settings WHERE user_id=?').get(userId) as any;
  if (!row) return envConfig();
  try {
    return { baseUrl: row.base_url, apiKey: decrypt(userId, row.api_key_enc), model: row.model, api: normalizeApi(row.api), source: 'custom' };
  } catch {
    // Fail closed: never silently send this user's prompts to the deployment default.
    return {
      baseUrl: row.base_url, apiKey: '', model: row.model, api: normalizeApi(row.api), source: 'custom-error',
      error: 'Saved provider key can no longer be decrypted. Re-enter it in Settings > Model & provider.',
    };
  }
}

/** Public view for the settings API: never includes the key itself. */
export function providerStatus(userId: string) {
  const cfg = providerForUser(userId);
  const row = db.prepare('SELECT updated_at FROM provider_settings WHERE user_id=?').get(userId) as any;
  const custom = cfg.source !== 'env';
  return {
    source: cfg.source,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    api: cfg.api,
    hasKey: custom ? Boolean(cfg.apiKey) : false,
    keyHint: custom ? hint(cfg.apiKey) : null,
    isXai: isXaiUrl(cfg.baseUrl),
    updatedAt: row?.updated_at ?? null,
    error: cfg.error ?? null,
    env: { baseUrl: env.llmBaseUrl, model: env.llmModel },
  };
}

export function saveProvider(
  userId: string,
  input: { baseUrl?: unknown; model?: unknown; api?: unknown; apiKey?: unknown },
): { ok: true; status: ReturnType<typeof providerStatus> } | { ok: false; error: string } {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!baseUrl) return { ok: false, error: 'Enter a valid http(s) base URL (plain http only for local addresses).' };
  const model = String(input.model ?? '').trim();
  if (!model) return { ok: false, error: 'Enter the model name your provider expects.' };
  if (model.length > 200) return { ok: false, error: 'The model name is too long.' };
  const api = normalizeApi(input.api);
  const existing = db.prepare('SELECT base_url, api_key_enc FROM provider_settings WHERE user_id=?').get(userId) as any;
  const key = String(input.apiKey ?? '').trim();
  if (key.length > 500) return { ok: false, error: 'The API key is too long.' };
  let enc: string;
  if (key) enc = encrypt(userId, key);
  // A saved key belongs to the endpoint it was entered for: never send it to a new host.
  else if (existing && existing.base_url === baseUrl) enc = existing.api_key_enc;
  else return { ok: false, error: 'Enter the API key for this provider.' };
  db.prepare(
    `INSERT INTO provider_settings (user_id, base_url, model, api, api_key_enc, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET base_url=excluded.base_url, model=excluded.model,
       api=excluded.api, api_key_enc=excluded.api_key_enc, updated_at=excluded.updated_at`,
  ).run(userId, baseUrl, model, api, enc, now());
  return { ok: true, status: providerStatus(userId) };
}

export function clearProvider(userId: string) {
  db.prepare('DELETE FROM provider_settings WHERE user_id=?').run(userId);
  return providerStatus(userId);
}

export function isXaiUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'x.ai' || host.endsWith('.x.ai');
  } catch {
    return false;
  }
}

// ---------- per-job context ----------

const als = new AsyncLocalStorage<ProviderConfig>();

export function currentProvider(): ProviderConfig {
  return als.getStore() ?? envConfig();
}

/** Run a bot job with that bot's owner's provider config. */
export function withProviderForBot<T>(botId: string, fn: () => T): T {
  const row = db.prepare('SELECT user_id FROM bots WHERE id=?').get(botId) as any;
  return als.run(providerForUser(row?.user_id), fn);
}

// ---------- connection test ----------

// Cache by base URL plus a hash of the key: the Map must never retain raw keys.
const clients = new Map<string, OpenAI>();
const CLIENT_CACHE_MAX = 32;

/** Cached OpenAI-compatible client for a config (clients are cheap but not free). */
export function providerClient(cfg: ProviderConfig = currentProvider()): OpenAI {
  if (cfg.source === 'custom-error') throw new Error(cfg.error ?? 'Provider settings are unreadable.');
  const id = `${cfg.baseUrl}\u0000${crypto.createHash('sha256').update(cfg.apiKey).digest('hex')}`;
  const cached = clients.get(id);
  if (cached) {
    clients.delete(id);
    clients.set(id, cached);
    return cached;
  }
  const client = new OpenAI({ apiKey: cfg.apiKey || 'unused', baseURL: cfg.baseUrl, timeout: 360_000, fetch: safeFetch as any });
  clients.set(id, client);
  if (clients.size > CLIENT_CACHE_MAX) clients.delete(clients.keys().next().value as string);
  return client;
}

export async function testProvider(cfg: ProviderConfig): Promise<{ ok: boolean; latencyMs: number | null; model: string; error?: string }> {
  const started = Date.now();
  try {
    const res = await providerClient(cfg).chat.completions.create(
      { model: cfg.model, messages: [{ role: 'user', content: 'Reply with the single word: ok' }], max_tokens: 5 },
      { timeout: 20_000, maxRetries: 0 } as any,
    );
    return { ok: true, latencyMs: Date.now() - started, model: res.model || cfg.model };
  } catch (e: any) {
    return { ok: false, latencyMs: null, model: cfg.model, error: String(e?.message ?? e).slice(0, 300) };
  }
}
