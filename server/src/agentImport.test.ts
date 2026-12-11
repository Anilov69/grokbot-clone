/**
 * Unit tests for the agent import parser. No database needed:
 * `npx tsx src/agentImport.test.ts`
 */
import assert from 'node:assert/strict';
import { AgentImportError, parseAgentFile } from './lib/agentImport.js';

function errors(fn: () => unknown): AgentImportError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof AgentImportError, `expected AgentImportError, got ${e}`);
    return e;
  }
  assert.fail('expected an error');
}

// canonical JSON
let r = parseAgentFile('a.json', JSON.stringify({ format: 'grokbot.agent', version: 1, name: ' Research Buddy ', instructions: 'Be thorough.', effort: 'high' }));
assert.equal(r.draft.name, 'Research Buddy');
assert.equal(r.draft.effort, 'high');
assert.equal(r.warnings.length, 0);

// bare JSON
r = parseAgentFile('a.json', JSON.stringify({ name: 'Bare', avatarColor: 'blue' }));
assert.equal(r.draft.name, 'Bare');
assert.equal(r.draft.avatarColor, 'blue');

// nested envelope
r = parseAgentFile('a.json', JSON.stringify({ agent: { name: 'Nested' } }));
assert.equal(r.draft.name, 'Nested');

// unknown model is a warning, not an error
r = parseAgentFile('a.json', JSON.stringify({ name: 'M', model: 'grok-4' }));
assert.ok(r.warnings.some((w) => w.includes('model "grok-4"')));
assert.equal((r.draft as any).model, undefined);

// control fields stripped with a warning
r = parseAgentFile('a.json', JSON.stringify({ name: 'C', isPrimary: true, hidden: true }));
assert.equal((r.draft as any).isPrimary, undefined);
assert.ok(r.warnings.some((w) => w.includes('isPrimary')));

// markdown with front matter
r = parseAgentFile('research.md', '---\nname: Research\neffort: low\navatarColor: violet\n---\nYou read sources.');
assert.equal(r.draft.name, 'Research');
assert.equal(r.draft.effort, 'low');
assert.equal(r.draft.instructions, 'You read sources.');

// markdown without front matter uses the filename
r = parseAgentFile('helper.md', 'Just do the thing.');
assert.equal(r.draft.name, 'helper');
assert.equal(r.draft.instructions, 'Just do the thing.');

// errors
assert.equal(errors(() => parseAgentFile('a.json', '')).errors[0].field, 'content');
assert.equal(errors(() => parseAgentFile('a.json', '{not json')).errors[0].field, 'content');
assert.equal(errors(() => parseAgentFile('a.json', '[]')).errors[0].field, 'content');
assert.equal(errors(() => parseAgentFile('a.json', JSON.stringify({ instructions: 'x' }))).errors[0].field, 'name');
assert.equal(errors(() => parseAgentFile('a.json', JSON.stringify({ name: 'x'.repeat(61) }))).errors[0].field, 'name');
assert.equal(errors(() => parseAgentFile('a.json', JSON.stringify({ name: 'x', instructions: 'y'.repeat(8001) }))).errors[0].field, 'instructions');
assert.equal(errors(() => parseAgentFile('a.json', JSON.stringify({ name: 'x', effort: 'max' }))).errors[0].field, 'effort');
assert.equal(errors(() => parseAgentFile('a.json', JSON.stringify({ name: 'x', format: 'other' }))).errors[0].field, 'format');
assert.equal(errors(() => parseAgentFile('a.json', JSON.stringify({ name: 'x', version: 2 }))).errors[0].field, 'version');
assert.equal(errors(() => parseAgentFile('a.json', '{"name":"x"}\u0000')).errors[0].field, 'content');

// oversized file is 413
const big = errors(() => parseAgentFile('a.json', 'x'.repeat(256 * 1024 + 1)));
assert.equal(big.status, 413);

console.log('agentImport: ok');
