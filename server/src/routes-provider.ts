import { Hono } from 'hono';
import { requireUser, type AuthVars } from './lib/auth.js';
import {
  clearProvider,
  normalizeApi,
  normalizeBaseUrl,
  providerForUser,
  providerStatus,
  saveProvider,
  testProvider,
} from './provider.js';

/**
 * Model provider settings: read, save, reset and test the OpenAI-compatible
 * endpoint used for text work. Mounted at /api/provider; every path needs a
 * signed-in user. The API key is stored encrypted and never returned.
 */
export const providerApi = new Hono<AuthVars>();
providerApi.use('*', requireUser);

/** Parse a JSON body, tolerating malformed or non-object input. */
async function readBody(c: any): Promise<Record<string, unknown>> {
  const raw = await c.req.json().catch(() => null);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

providerApi.get('/', (c) => c.json(providerStatus(c.get('user').id)));

providerApi.put('/', async (c) => {
  const r = saveProvider(c.get('user').id, await readBody(c));
  return r.ok ? c.json(r.status) : c.json({ error: r.error }, 400);
});

providerApi.delete('/', (c) => c.json(clearProvider(c.get('user').id)));

// A connection test costs a provider request, so cap it per user (5 per minute).
const testHits = new Map<string, number[]>();
function allowTest(userId: string): boolean {
  const t = Date.now();
  const hits = (testHits.get(userId) ?? []).filter((h) => t - h < 60_000);
  if (hits.length >= 5) return false;
  hits.push(t);
  testHits.set(userId, hits);
  return true;
}

/** Try a provider (the posted draft, or the saved settings with blanks filled in). */
providerApi.post('/test', async (c) => {
  const userId = c.get('user').id;
  if (!allowTest(userId)) return c.json({ ok: false, latencyMs: null, model: '', error: 'Too many tests. Try again in a minute.' }, 429);
  const p = await readBody(c);
  const saved = providerForUser(userId);
  const baseUrl = normalizeBaseUrl(p.baseUrl) ?? saved.baseUrl;
  const model = String(p.model ?? '').trim().slice(0, 200) || saved.model;
  const postedKey = String(p.apiKey ?? '').trim().slice(0, 500);
  // The deployment key (or another endpoint's saved key) must never be sent to a different host.
  const sameEndpoint = baseUrl === saved.baseUrl;
  const apiKey = postedKey || (sameEndpoint && saved.source !== 'custom-error' ? saved.apiKey : '');
  if (!apiKey) {
    return c.json({ ok: false, latencyMs: null, model, error: 'Enter an API key for this endpoint.' });
  }
  const cfg = { baseUrl, model, api: normalizeApi(p.api ?? saved.api), apiKey, source: saved.source };
  return c.json(await testProvider(cfg));
});
