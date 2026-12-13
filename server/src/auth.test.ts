/**
 * Email + password sign-in: hashing, register/login/logout routes and the
 * promise that passwords are only ever stored hashed.
 * Run with a throwaway DB and dummy required env (see package.json test:auth).
 */
import assert from 'node:assert/strict';
import { db } from './db.js';
import { hashPassword, verifyPassword } from './lib/auth.js';
import { api } from './routes.js';

// The DB file survives between runs; start from a clean slate.
db.exec('DELETE FROM auth_sessions; DELETE FROM bots; DELETE FROM users;');

// ---------- hashing ----------
const password = 'correct horse battery staple';
const stored = hashPassword(password);
assert.ok(stored.startsWith('scrypt$'), 'hashes are tagged with their scheme');
assert.ok(!stored.includes(password), 'the hash must not contain the password');
assert.equal(verifyPassword(password, stored), true);
assert.equal(verifyPassword('wrong password', stored), false);
assert.equal(verifyPassword(password, ''), false, 'an empty stored hash never verifies');
assert.equal(verifyPassword(password, null), false);
assert.equal(verifyPassword(password, 'garbage'), false);

// ---------- routes ----------
const email = 'auth-test@example.com';
const goodPassword = 'hunter2hunter2';
const post = (path: string, body: unknown, cookie?: string) =>
  api.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const sessionCookie = (r: Response) => {
  const raw = r.headers.get('set-cookie') ?? '';
  assert.match(raw, /grokbot_session=/, 'a session cookie is set');
  assert.match(raw, /HttpOnly/i);
  return raw.split(';')[0];
};

// A short password is rejected before any account is made.
let r = await post('/auth/register', { email, password: 'short' });
assert.equal(r.status, 400);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE email=?').get(email)!.n, 0, 'no user is created');

// A valid registration creates the user and signs them in.
r = await post('/auth/register', { email, password: goodPassword, name: 'Auth Test' });
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { ok: true });
const cookie = sessionCookie(r);

// The same email cannot register twice.
r = await post('/auth/register', { email: email.toUpperCase(), password: goodPassword });
assert.equal(r.status, 409);

// Logging out drops the session.
r = await post('/auth/logout', {}, cookie);
assert.equal(r.status, 200);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_sessions').get()!.n, 0);

// A wrong password is refused, the right one signs back in.
r = await post('/auth/login', { email, password: 'not-the-password' });
assert.equal(r.status, 401);
r = await post('/auth/login', { email, password: goodPassword });
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { ok: true });
sessionCookie(r);

// ---------- storage ----------
const row = db.prepare('SELECT password_hash FROM users WHERE email=?').get(email) as any;
assert.ok(row.password_hash.startsWith('scrypt$'), 'the password is stored only as a scrypt hash');
assert.notEqual(row.password_hash, goodPassword);
assert.ok(!row.password_hash.includes(goodPassword), 'the plain password is never stored');

console.log('auth: all checks passed');
process.exit(0);
