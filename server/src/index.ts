import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { env } from './env.js';
import { api } from './routes.js';
import { db } from './db.js';
import { attachVncRelay } from './vnc.js';
import {initRoutines, setRoutineEnqueue } from './routines.js';
import { initTriggers } from './triggers.js';
import { initProactive } from './proactive.js';
import { initSubagents } from './agent/subagents.js';
import { initRooms } from './agent/rooms.js';
import { checkinsApi } from './routes-proactive.js';
import { roomsApi } from './routes-rooms.js';
import {enqueue, drainQueue, recoverPending } from './agent/loop.js';
import { desSelfTest } from './lib/des.js';
import { configApi } from './routes-config.js';
import { providerApi } from './routes-provider.js';
import { startIdleWatcher } from './idle.js';
import { startMemoryConsolidation } from './agent/memory.js';
import { initMessaging } from './messaging.js';

if (!desSelfTest()) throw new Error('DES self-test failed');
initSubagents();
initRooms();
initMessaging();

const app = new Hono();
app.get('/api/health', (c) => c.json({ ok: true, model: env.llmModel }));
app.route('/api/checkins', checkinsApi);
app.route('/api/rooms', roomsApi);
app.route('/api', api);
app.route('/api', configApi);
app.route('/api/provider', providerApi);

// Public shareable Pages: anyone with the link can view them. The sandbox
// CSP gives the page an opaque origin, so its scripts can't read app cookies.
app.get('/p/:id', (c) => {
  const row = db.prepare('SELECT html FROM pages WHERE id=?').get(c.req.param('id')) as any;
  if (!row) return c.text('Page not found', 404);
  c.header('Content-Security-Policy', 'sandbox allow-scripts allow-popups allow-forms allow-modals allow-downloads');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.html(row.html);
});

// Serve the built web app in production.
const webDist = path.resolve(new URL('.', import.meta.url).pathname, '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use('/*', serveStatic({ root: webDist }));
  app.get('*', (c) => c.html(fs.readFileSync(path.join(webDist, 'index.html'), 'utf8')));
}

const server = serve({ fetch: app.fetch, port: env.port, hostname: env.host }, (info) => console.log(`[grokbot] server on http://localhost:${info.port} (model ${env.llmModel})`));
attachVncRelay(server as unknown as Server);
// GROKBOT_NO_SCHEDULER=1 for extra dev/test servers sharing a database copy, so routines and triggers don't fire twice.
setRoutineEnqueue(enqueue);
if (process.env.GROKBOT_NO_SCHEDULER !== '1') {
  initRoutines(enqueue);
  void initTriggers(enqueue);
initProactive(enqueue);
} else console.log('[grokbot] scheduler disabled (GROKBOT_NO_SCHEDULER=1)');
// Turns and approvals that were waiting when the server stopped.
drainQueue();
recoverPending();
startIdleWatcher();
startMemoryConsolidation();

// Stop the HTTP server and every detached desktop process it started.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, async () => {
    try {
      const { shutdownAll } = await import('./local.js');
      await shutdownAll();
    } catch { /* local runtime not in use */ }
    server.close();
    process.exit(0);
  });
}
