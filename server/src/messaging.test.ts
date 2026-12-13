/**
 * Discord bridge: pairing with a code, ignoring bots, forwarding user text to
 * the linked bot and splitting long replies. The transport is stubbed, so no
 * network is involved.
 * Run with a throwaway DB and dummy required env (see package.json test:messaging).
 */
import assert from 'node:assert/strict';
import { db } from './db.js';
import { createTelegramCode, handleDiscordMessage, setDiscordTransport } from './messaging.js';

db.exec('DELETE FROM messaging_links; DELETE FROM messaging_codes; DELETE FROM bots; DELETE FROM users;');
// Added lazily by agent/subagents.ts at runtime; the test does not load it.
for (const col of ['parent_bot_id TEXT', 'hidden INTEGER NOT NULL DEFAULT 0']) {
  try {
    db.exec(`ALTER TABLE bots ADD COLUMN ${col}`);
  } catch {}
}
db.prepare('INSERT INTO users(id,email,name,created_at) VALUES (?,?,?,?)').run('usr_msg', 'msg@example.com', 'Msg', Date.now());
db.prepare('INSERT INTO bots(id,user_id,name,is_primary,created_at,updated_at) VALUES (?,?,?,1,?,?)').run('bot_msg', 'usr_msg', 'Bot', Date.now(), Date.now());

const sent: { path: string; body: any }[] = [];
setDiscordTransport({
  async get() {
    return [];
  },
  async post(path, body) {
    sent.push({ path, body });
    return { ok: true };
  },
});

const channel = '123456789';
const msg = (content: string, extra: any = {}) => ({ channel_id: channel, content, author: { bot: false }, ...extra });

// Not paired yet: a nudge, no link, no bot message.
await handleDiscordMessage(msg('hello'));
assert.equal((db.prepare('SELECT COUNT(*) n FROM messaging_links').get() as any).n, 0);
assert.match(sent.at(-1)!.body.content, /Not linked yet/);

// Bots (including ourselves) are ignored entirely.
const before = sent.length;
await handleDiscordMessage(msg('/start ABC123', { author: { bot: true } }));
assert.equal(sent.length, before);

// Pair with a code, then the same channel is linked.
const code = createTelegramCode('usr_msg', 'discord');
await handleDiscordMessage(msg(`/start ${code.toLowerCase()}`));
const link = db.prepare('SELECT * FROM messaging_links WHERE channel=? AND external_id=?').get('discord', channel) as any;
assert.equal(link?.user_id, 'usr_msg');
assert.equal(link?.bot_id, 'bot_msg');
assert.match(sent.at(-1)!.body.content, /Linked/);

// A normal message becomes a user message for that bot.
await handleDiscordMessage(msg('write me a haiku'));
const row = db.prepare("SELECT * FROM rows WHERE bot_id=? AND kind='message' ORDER BY seq DESC LIMIT 1").get('bot_msg') as any;
assert.equal(JSON.parse(row.body).role, 'user');
assert.equal(JSON.parse(row.body).text, 'write me a haiku');

// Long replies are split under Discord's 2000-character cap.
sent.length = 0;
const { forwardEvent } = await import('./messaging.js');
forwardEvent('usr_msg', {
  type: 'rows',
  rows: [{ kind: 'message', botId: 'bot_msg', seq: 999, body: { role: 'bot', text: 'x'.repeat(4500) } }],
} as any);
await new Promise((r) => setTimeout(r, 50));
assert.equal(sent.length, 3);
assert.ok(sent.every((s) => s.body.content.length <= 2000));

console.log('messaging: all checks passed');
