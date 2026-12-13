/**
 * HTTP plugin.
 *
 * Fetches a public HTTPS URL and returns its readable text or JSON. GET only,
 * HTTPS only, with a response size limit, a timeout, a redirect limit, and a
 * guard against private/loopback addresses. No dependencies.
 */
import { isIP } from 'node:net';

const TIMEOUT_MS = 20000;
const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'grokbot-http-plugin';

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const kind = isIP(host);
  if (!kind) return false;
  if (kind === 4) {
    const [a, b] = host.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  return host === '::' || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80');
}

/** Validate a URL for this plugin and return the parsed URL object. */
function checkUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    throw new Error('url must be a full URL, for example "https://example.com/page".');
  }
  if (url.protocol !== 'https:') throw new Error('only https URLs are allowed.');
  if (url.username || url.password) throw new Error('URLs with embedded credentials are not allowed.');
  if (isPrivateHost(url.hostname)) throw new Error('that host is private or local; only public hosts are allowed.');
  return url;
}

async function get(startUrl) {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res;
    try {
      res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.8' },
      });
    } catch (e) {
      throw new Error(`could not fetch ${current.href} (${e?.message ?? e}).`);
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`HTTP ${res.status} redirect without a Location header.`);
      const next = checkUrl(new URL(location, current).href);
      current = next;
      continue;
    }
    return { res, finalUrl: current };
  }
  throw new Error('too many redirects.');
}

async function readLimited(res) {
  if (!res.body) return { text: '', truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return { text: Buffer.concat(chunks).toString('utf8'), truncated: true };
    }
    chunks.push(Buffer.from(value));
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated: false };
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/** Turn an HTML document into readable text. */
function htmlToText(html) {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const tools = [
  {
    name: 'fetch_url',
    description:
      'Fetch a public HTTPS URL with GET and return its content: pretty-printed JSON for JSON responses, readable text for HTML, raw text otherwise. Redirects are followed (up to 5) and responses are capped at 2 MB.',
    label: 'Fetching a URL',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https URL to fetch.' },
        format: { type: 'string', enum: ['auto', 'text', 'json'], description: 'How to render the body. Default "auto" (by content type).' },
        maxChars: { type: 'integer', description: 'Maximum characters returned, 200-50000. Default 8000.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    run: async (args) => {
      try {
        const url = checkUrl(args.url);
        const format = ['auto', 'text', 'json'].includes(args.format) ? args.format : 'auto';
        const maxChars = Math.min(50000, Math.max(200, Number.isInteger(args.maxChars) ? args.maxChars : 8000));
        const { res, finalUrl } = await get(url);
        if (!res.ok) {
          return { output: `HTTP ${res.status} ${res.statusText} from ${finalUrl.href}`, summary: `${res.status} ${finalUrl.host}` };
        }
        const { text, truncated } = await readLimited(res);
        const type = (res.headers.get('content-type') ?? '').toLowerCase();
        let body;
        if (format === 'json' || (format === 'auto' && (type.includes('json') || /^\s*[[{]/.test(text)))) {
          try {
            body = JSON.stringify(JSON.parse(text), null, 2);
          } catch {
            body = text;
          }
        } else if (format === 'text' || !type.includes('html')) {
          body = text;
        } else {
          body = htmlToText(text);
        }
        const notes = [];
        if (truncated) notes.push('response was larger than 2 MB and was cut off');
        if (body.length > maxChars) {
          body = `${body.slice(0, maxChars)}\n\n[truncated at ${maxChars} characters]`;
        }
        const header = `${finalUrl.href} → HTTP ${res.status}${type ? `, ${type.split(';')[0]}` : ''}`;
        const footer = notes.length ? `\n\n[note: ${notes.join('; ')}]` : '';
        return { output: `${header}\n\n${body}${footer}`, summary: `${res.status} ${finalUrl.host}` };
      } catch (e) {
        return { output: `HTTP: ${e?.message ?? e}` };
      }
    },
  },
];
