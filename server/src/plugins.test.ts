/**
 * Plugin registry tests, against a throwaway plugins folder:
 *   GROKBOT_PLUGINS_DIR=/tmp/... DB_PATH=/tmp/x.db SESSION_SECRET=test npx tsx src/plugins.test.ts
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'grokbot-plugins-'));
process.env.GROKBOT_PLUGINS_DIR = dir;
mkdirSync(join(dir, 'demo'));
writeFileSync(join(dir, 'demo', 'plugin.json'), JSON.stringify({ name: 'demo', title: 'Demo', description: 'Test plugin' }));
writeFileSync(join(dir, 'demo', 'index.js'), `
export const tools = [
  {
    name: 'echo',
    description: 'Echo the text back.',
    label: 'Echoing',
    needsApproval: true,
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    run: async (args, ctx) => ({ output: String(args.text) + ' from ' + ctx.botId, summary: 'echoed' })
  },
  { name: 'bad name!', description: 'invalid', parameters: { type: 'object' }, run: async () => 'x' }
];
`);

const { isPluginTool, pluginPolicy, pluginSchemas, pluginStatus, runPluginTool, setPluginEnabled } = await import('./plugins.js');

const schemas = await pluginSchemas();
assert.equal(schemas.length, 1, 'only the valid tool is registered');
assert.equal(schemas[0].name, 'plugin__demo__echo');
assert.ok(isPluginTool('plugin__demo__echo'));
assert.equal(await pluginPolicy('plugin__demo__echo'), 'ask', 'needsApproval maps to an approval request');

const r = await runPluginTool('plugin__demo__echo', { text: 'hi' }, { userId: 'u1', botId: 'b1' });
assert.equal(r.output, 'hi from b1');

assert.equal(await setPluginEnabled('demo', false), true);
assert.equal((await pluginSchemas()).length, 0, 'disabled plugins expose no tools');
assert.equal((await pluginStatus())[0].enabled, false);
assert.equal(await setPluginEnabled('nope', false), false);

const missing = await runPluginTool('plugin__nope__x', {}, { userId: 'u1', botId: 'b1' });
assert.match(missing.output as string, /not available/);

console.log('plugins: ok');
