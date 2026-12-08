/**
 * Provider settings: validation, encrypted storage, masking and a live test
 * against a local fake OpenAI-compatible server.
 * Run with a throwaway DB and dummy required env (see package.json test:provider).
 */
import http from 'node:http';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { assertAllowedUrl, clearProvider, currentProvider, providerForUser, providerStatus, saveProvider, testProvider, withProviderForBot } from './provider.js';

const userId = 'u_test';
// The DB file survives between runs; start from a clean slate.
db.exec('DELETE FROM provider_settings; DELETE FROM bots; DELETE FROM users;');
db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run(userId, 'test@example.com', 'Test', Date.now());

// Invalid inputs are rejected with a readable message.
assert.equal(saveProvider(userId, { baseUrl: 'not a url', model: 'm' }).ok, false);
assert.equal(saveProvider(userId, { baseUrl: 'http://example.com/v1', model: 'm' }).ok, false, 'plain http is only for local providers');
assert.equal(saveProvider(userId, { baseUrl: 'https://api.example.com/v1', model: '' }).ok, false);

// A valid save stores the key encrypted and reports only a hint.
const key = 'sk-test-1234567890abcd';
const saved = saveProvider(userId, { baseUrl: 'https://api.example.com/v1/', model: 'test-model', api: 'chat', apiKey: key });
assert.ok(saved.ok);
const row = db.prepare('SELECT * FROM provider_settings WHERE user_id=?').get(userId) as any;
assert.ok(!row.api_key_enc.includes(key), 'the key must not be stored in plaintext');
assert.equal(row.base_url, 'https://api.example.com/v1', 'trailing slash is trimmed');
const status = providerStatus(userId);
assert.equal(status.source, 'custom');
assert.equal(status.hasKey, true);
assert.equal(status.keyHint, '…abcd');
assert.ok(!JSON.stringify(status).includes(key), 'the key must never be returned');
assert.equal(providerForUser(userId).apiKey, key, 'the key decrypts back');

// Keeping the key when the field is left blank.
saveProvider(userId, { baseUrl: 'https://api.example.com/v1', model: 'other-model', api: 'auto' });
assert.equal(providerForUser(userId).apiKey, key);
assert.equal(providerForUser(userId).model, 'other-model');

// A changed base URL never reuses the previous endpoint's key.
const moved = saveProvider(userId, { baseUrl: 'https://other.example.com/v1', model: 'm' });
assert.equal(moved.ok, false, 'the old key must not follow a new base URL');
assert.equal(providerForUser(userId).apiKey, key, 'the failed save leaves the old settings intact');

// The stored key is bound to its user: a row moved to another account fails closed.
db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run('u_other', 'other@example.com', 'Other', Date.now());
db.prepare('UPDATE provider_settings SET user_id=? WHERE user_id=?').run('u_other', userId);
const sealed = providerStatus('u_other');
assert.equal(sealed.source, 'custom-error', 'a swapped row must not decrypt under another user');
assert.ok(sealed.error);
assert.equal(sealed.keyHint, null);
db.prepare('DELETE FROM provider_settings WHERE user_id=?').run('u_other');

// Clear goes back to the server default.
clearProvider(userId);
assert.equal(providerStatus(userId).source, 'env');

// Without a saved row the deployment key is never copied into a user's settings.
assert.equal(saveProvider(userId, { baseUrl: 'https://api.example.com/v1', model: 'm' }).ok, false);

// A nested job (bot-to-bot) gets the recipient's provider, not the sender's.
db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run('u_a', 'a@example.com', 'A', Date.now());
db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run('u_b', 'b@example.com', 'B', Date.now());
for (const [uid, bid] of [['u_a', 'b_a'], ['u_b', 'b_b']] as const) {
  db.prepare('INSERT INTO bots (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(bid, uid, bid, Date.now(), Date.now());
  assert.ok(saveProvider(uid, { baseUrl: 'https://api.example.com/v1', model: `model-${bid}`, apiKey: `sk-${bid}-1234` }).ok);
}
assert.equal(withProviderForBot('b_a', () => currentProvider().model), 'model-b_a');
assert.equal(withProviderForBot('b_a', () => withProviderForBot('b_b', () => currentProvider().model)), 'model-b_b');

// Connection test against a fake OpenAI-compatible endpoint.
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    assert.equal(req.url, '/v1/chat/completions');
    const body = JSON.parse(raw);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'x', object: 'chat.completion', model: body.model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
    }));
  });
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
const port = (srv.address() as any).port;
const good = await testProvider({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'k', model: 'fake', api: 'chat', source: 'custom' });
assert.equal(good.ok, true);
assert.equal(good.model, 'fake');
const bad = await testProvider({ baseUrl: 'https://127.0.0.1:1/v1', apiKey: 'k', model: 'fake', api: 'chat', source: 'custom' });
assert.equal(bad.ok, false);
assert.ok(bad.error);
srv.close();

// Private non-loopback addresses (metadata, LAN) are refused by default.
await assert.rejects(() => assertAllowedUrl('http://169.254.169.254'), /private address/);
await assertAllowedUrl(`http://127.0.0.1:${port}/v1`);

console.log('provider settings: all checks passed');
