import { createHmac, timingSafeEqual } from 'node:crypto';
import { db, now } from './db.js';
import { hub } from './lib/hub.js';
import { appendRow } from './store.js';
import { enqueue } from './agent/loop.js';
import type { ServerEvent } from './types.js';

/**
 * Chat-app bridges: talk to your bot from Telegram, Slack or Discord.
 *
 * Telegram needs TELEGRAM_BOT_TOKEN from @BotFather. Pairing: send
 * /start <code> to the bot, where <code> comes from POST /api/messaging/telegram/code.
 * On a single-user server, a plain /start links the only user automatically.
 * Incoming text becomes a normal user message for the bot; the bot's replies
 * are forwarded back to the chat.
 */

interface Link {
  channel: string;
  external_id: string;
  user_id: string;
  bot_id: string;
}

interface TgTransport {
  call(method: string, body?: any): Promise<any>;
}

const TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';

const realTransport: TgTransport = {
  async call(method, body) {
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return r.json();
  },
};

let transport: TgTransport = realTransport;
/** Swap the Telegram transport (tests, or a different gateway). */
export function setTelegramTransport(t: TgTransport) {
  transport = t;
}

const subs = new Map<string, () => void>();
const forwarded = new Map<string, number>();

function linksForUser(userId: string): Link[] {
  return db.prepare('SELECT * FROM messaging_links WHERE user_id=?').all(userId) as Link[];
}

function subscribeUser(userId: string) {
  if (subs.has(userId)) return;
  const off = hub.subscribe(userId, (ev) => {
    try {
      forwardEvent(userId, ev);
    } catch (e) {
      console.error('[messaging] forward', e);
    }
  });
  subs.set(userId, off);
}

/** Forward final bot messages to every linked chat of that user. Exported for tests. */
export function forwardEvent(userId: string, ev: ServerEvent) {
  if (ev.type !== 'rows') return;
  for (const row of ev.rows as any[]) {
    if (row.kind !== 'message') continue;
    const body = row.body ?? {};
    if (body.role !== 'bot' || body.streaming || !body.text) continue;
    const key = `${row.botId}:${row.seq}`;
    if ((forwarded.get(key) ?? 0) >= 1) continue;
    forwarded.set(key, 1);
    for (const link of linksForUser(userId)) {
      if (link.bot_id !== row.botId) continue;
      void sendVia(link.channel, link.external_id, String(body.text));
    }
  }
}

const DISCORD_TOKEN = process.env.DISCORD_BOT_TOKEN ?? '';
const DISCORD_CHANNEL = process.env.DISCORD_CHANNEL_ID ?? '';

interface DiscordTransport {
  get(path: string): Promise<any>;
  post(path: string, body: any): Promise<any>;
}

let discordTransport: DiscordTransport = {
  async get(path) {
    const r = await fetch(`https://discord.com/api/v10${path}`, { headers: { authorization: `Bot ${DISCORD_TOKEN}` } });
    return r.json();
  },
  async post(path, body) {
    const r = await fetch(`https://discord.com/api/v10${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bot ${DISCORD_TOKEN}` },
      body: JSON.stringify(body),
    });
    return r.json();
  },
};
/** Swap the Discord transport (tests). */
export function setDiscordTransport(t: DiscordTransport) {
  discordTransport = t;
}

// Discord caps messages at 2000 characters.
async function sendDiscord(channel: string, text: string) {
  for (let i = 0; i < text.length; i += 1900) {
    await discordTransport.post(`/channels/${channel}/messages`, { content: text.slice(i, i + 1900) }).catch((e) => console.error('[messaging] discord send', e));
  }
}

/** Handle one Discord channel message. Exported so it can be tested without the network. */
export async function handleDiscordMessage(m: any) {
  if (m?.author?.bot || !m?.content || !m?.channel_id) return;
  const channel = String(m.channel_id);
  const text = String(m.content).trim();

  if (text.startsWith('/start')) {
    const code = text.split(/\s+/)[1]?.toUpperCase();
    const row = code ? (db.prepare('SELECT * FROM messaging_codes WHERE code=? AND channel=? AND expires_at>?').get(code, 'discord', now()) as any) : null;
    if (!row) {
      await sendDiscord(channel, 'Send /start <code> with a code from the app.');
      return;
    }
    const botId = primaryBot(row.user_id);
    if (!botId) {
      await sendDiscord(channel, 'No bot found for that account yet.');
      return;
    }
    db.prepare('INSERT INTO messaging_links(channel,external_id,user_id,bot_id,created_at) VALUES (?,?,?,?,?) ON CONFLICT(channel,external_id) DO UPDATE SET user_id=excluded.user_id, bot_id=excluded.bot_id').run('discord', channel, row.user_id, botId, now());
    db.prepare('DELETE FROM messaging_codes WHERE code=?').run(code);
    subscribeUser(row.user_id);
    await sendDiscord(channel, 'Linked. Send me anything and I will pass it to your bot.');
    return;
  }

  const linkRow = db.prepare('SELECT * FROM messaging_links WHERE channel=? AND external_id=?').get('discord', channel) as Link | undefined;
  if (!linkRow) {
    await sendDiscord(channel, 'Not linked yet. Send /start <code> first.');
    return;
  }
  appendRow(linkRow.bot_id, 'message', { type: 'message', role: 'user', text });
  enqueue(linkRow.bot_id, { type: 'user', text });
}

// Discord has no simple long-poll like Telegram, so one channel is polled over
// REST. Snowflake ids are numeric strings, so they compare as BigInt.
const newerId = (a: string | null, b: string) => !a || BigInt(b) > BigInt(a);

async function discordPollLoop() {
  for (;;) {
    try {
      const state = db.prepare('SELECT value FROM messaging_state WHERE key=?').get('discord:last') as any;
      let last: string | null = state?.value ?? null;
      if (!last) {
        const latest = await discordTransport.get(`/channels/${DISCORD_CHANNEL}/messages?limit=1`);
        const id = Array.isArray(latest) ? latest[0]?.id : null;
        if (id) db.prepare('INSERT INTO messaging_state(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('discord:last', String(id));
      } else {
        const msgs = await discordTransport.get(`/channels/${DISCORD_CHANNEL}/messages?limit=20&after=${last}`);
        if (Array.isArray(msgs)) {
          for (const m of msgs.sort((x: any, y: any) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1))) {
            if (!newerId(last, String(m.id))) continue;
            last = String(m.id);
            db.prepare('INSERT INTO messaging_state(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('discord:last', last);
            await handleDiscordMessage(m);
          }
        }
      }
    } catch (e: any) {
      console.error('[messaging] discord poll', e?.message ?? e);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

const SLACK_SECRET = process.env.SLACK_SIGNING_SECRET ?? '';
const SLACK_TOKEN = process.env.SLACK_BOT_TOKEN ?? '';

let slackTransport: TgTransport = {
  async call(method, body) {
    const r = await fetch(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${SLACK_TOKEN}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return r.json();
  },
};
/** Swap the Slack transport (tests). */
export function setSlackTransport(t: TgTransport) {
  slackTransport = t;
}

/** Verify Slack's X-Slack-Signature over the raw request body. */
export function verifySlack(raw: string, ts: string | undefined, sig: string | undefined): boolean {
  if (!SLACK_SECRET || !ts || !sig || !/^\d+$/.test(ts)) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const expected = `v0=${createHmac('sha256', SLACK_SECRET).update(`v0:${ts}:${raw}`).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function sendSlack(channel: string, text: string) {
  for (let i = 0; i < text.length; i += 3800) {
    await slackTransport.call('chat.postMessage', { channel, text: text.slice(i, i + 3800) }).catch((e) => console.error('[messaging] slack send', e));
  }
}

function sendVia(channel: string, externalId: string, text: string) {
  if (channel === 'slack') return sendSlack(externalId, text);
  if (channel === 'discord') return sendDiscord(externalId, text);
  return sendText(externalId, text);
}

/** Handle a Slack event_callback payload. Exported for tests. */
export async function handleSlackEvent(payload: any) {
  const ev = payload?.event;
  if (payload?.type !== 'event_callback' || ev?.type !== 'message' || ev.bot_id || ev.subtype || !ev.text) return;
  const channel = String(ev.channel);
  const text = String(ev.text).trim();

  if (text.startsWith('/start')) {
    const code = text.split(/\s+/)[1]?.toUpperCase();
    const row = code ? (db.prepare('SELECT * FROM messaging_codes WHERE code=? AND channel=? AND expires_at>?').get(code, 'slack', now()) as any) : null;
    if (!row) {
      await sendSlack(channel, 'Send /start <code> with a code from the app.');
      return;
    }
    const botId = primaryBot(row.user_id);
    db.prepare('INSERT INTO messaging_links(channel,external_id,user_id,bot_id,created_at) VALUES (?,?,?,?,?) ON CONFLICT(channel,external_id) DO UPDATE SET user_id=excluded.user_id, bot_id=excluded.bot_id').run('slack', channel, row.user_id, botId, now());
    db.prepare('DELETE FROM messaging_codes WHERE code=?').run(code);
    subscribeUser(row.user_id);
    await sendSlack(channel, 'Linked. Send me anything and I will pass it to your bot.');
    return;
  }

  const linkRow = db.prepare('SELECT * FROM messaging_links WHERE channel=? AND external_id=?').get('slack', channel) as Link | undefined;
  if (!linkRow) {
    await sendSlack(channel, 'Not linked yet. Send /start <code> first.');
    return;
  }
  appendRow(linkRow.bot_id, 'message', { type: 'message', role: 'user', text });
  enqueue(linkRow.bot_id, { type: 'user', text });
}

async function sendText(chatId: string, text: string) {
  // Telegram caps messages at 4096 characters.
  for (let i = 0; i < text.length; i += 4000) {
    await transport.call('sendMessage', { chat_id: chatId, text: text.slice(i, i + 4000) }).catch((e) => console.error('[messaging] send', e));
  }
}

function primaryBot(userId: string): string | null {
  const b = db.prepare('SELECT id FROM bots WHERE user_id=? AND COALESCE(hidden,0)=0 ORDER BY is_primary DESC, created_at ASC').get(userId) as any;
  return b?.id ?? null;
}

function link(userId: string, botId: string, chatId: string) {
  db.prepare('INSERT INTO messaging_links(channel,external_id,user_id,bot_id,created_at) VALUES (?,?,?,?,?) ON CONFLICT(channel,external_id) DO UPDATE SET user_id=excluded.user_id, bot_id=excluded.bot_id').run('telegram', chatId, userId, botId, now());
  subscribeUser(userId);
}

/** Issue a pairing code for the signed-in user (used by the web API). */
export function createTelegramCode(userId: string, channel = 'telegram'): string {
  const code = Math.random().toString(36).slice(2, 8).toUpperCase();
  db.prepare('INSERT INTO messaging_codes(code,channel,user_id,expires_at) VALUES (?,?,?,?)').run(code, channel, userId, now() + 15 * 60_000);
  return code;
}

/** Handle one Telegram update. Exported so it can be tested without the network. */
export async function handleTelegramUpdate(u: any) {
  const msg = u?.message;
  const chatId = msg?.chat?.id != null ? String(msg.chat.id) : null;
  const text: string | undefined = msg?.text?.trim();
  if (!chatId || !text) return;

  if (text.startsWith('/start')) {
    const code = text.split(/\s+/)[1]?.toUpperCase();
    let userId: string | undefined;
    if (code) {
      const row = db.prepare('SELECT * FROM messaging_codes WHERE code=? AND channel=? AND expires_at>?').get(code, 'telegram', now()) as any;
      if (row) {
        userId = row.user_id;
        db.prepare('DELETE FROM messaging_codes WHERE code=?').run(code);
      }
    } else {
      // Single-user server: the only user is the owner.
      const users = db.prepare('SELECT id FROM users').all() as any[];
      if (users.length === 1) userId = users[0].id;
    }
    if (!userId) {
      await transport.call('sendMessage', { chat_id: chatId, text: 'Send /start <code>. Get a code from the app (Messaging settings).' });
      return;
    }
    const botId = primaryBot(userId);
    if (!botId) {
      await transport.call('sendMessage', { chat_id: chatId, text: 'No bot found for that account yet.' });
      return;
    }
    link(userId, botId, chatId);
    await transport.call('sendMessage', { chat_id: chatId, text: 'Linked. Send me anything and I will pass it to your bot.' });
    return;
  }

  const linkRow = db.prepare('SELECT * FROM messaging_links WHERE channel=? AND external_id=?').get('telegram', chatId) as Link | undefined;
  if (!linkRow) {
    await transport.call('sendMessage', { chat_id: chatId, text: 'Not linked yet. Send /start first.' });
    return;
  }
  appendRow(linkRow.bot_id, 'message', { type: 'message', role: 'user', text });
  enqueue(linkRow.bot_id, { type: 'user', text });
}

async function pollLoop() {
  const state = db.prepare('SELECT value FROM messaging_state WHERE key=?').get('telegram:offset') as any;
  let offset = Number(state?.value ?? 0);
  for (;;) {
    try {
      const res = await transport.call('getUpdates', { offset, timeout: 50 });
      if (!res?.ok) throw new Error(res?.description ?? 'getUpdates failed');
      for (const u of res.result ?? []) {
        offset = Math.max(offset, (u.update_id ?? 0) + 1);
        db.prepare('INSERT INTO messaging_state(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('telegram:offset', String(offset));
        await handleTelegramUpdate(u);
      }
    } catch (e: any) {
      console.error('[messaging] telegram poll', e?.message ?? e);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/** Start the bridges (no-op unless the relevant token is configured). */
export function initMessaging() {
  for (const l of db.prepare('SELECT DISTINCT user_id FROM messaging_links').all() as any[]) subscribeUser(l.user_id);
  if (DISCORD_TOKEN && DISCORD_CHANNEL) {
    void discordPollLoop();
    console.log('[messaging] Discord bridge started');
  }
  if (!TOKEN) {
    console.log('[messaging] TELEGRAM_BOT_TOKEN not set; Telegram bridge off');
    return;
  }
  void pollLoop();
  console.log('[messaging] Telegram bridge started');
}
