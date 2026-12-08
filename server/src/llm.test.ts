/**
 * End-to-end provider test against a local fake OpenAI-compatible server.
 * Run twice: `LLM_API=chat npx tsx src/llm.test.ts` and `LLM_API=auto ...`.
 * `auto` also proves the fallback from an unsupported Responses endpoint.
 */
import http from 'node:http';
import assert from 'node:assert/strict';

const mode = process.env.LLM_API ?? 'chat';
let responsesHits = 0;

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    if (req.url === '/v1/responses') {
      responsesHits++;
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unknown endpoint', type: 'invalid_request_error' } }));
      return;
    }
    if (req.url !== '/v1/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    assert.equal(body.model, 'fake-model');
    assert.ok(Array.isArray(body.messages));
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (o: any) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      send({ choices: [{ delta: { content: 'Hi' } }] });
      send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'do_it', arguments: '{"a":' } }] } }] });
      send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] } }] });
      send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
      res.write('data: [DONE]\n\n');
      res.end();
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'cmpl_1',
        choices: [{ message: { role: 'assistant', content: 'Hi there' } }],
        usage: { prompt_tokens: 4, completion_tokens: 2 },
      }));
    }
  });
});

await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port;
process.env.LLM_BASE_URL = `http://127.0.0.1:${port}/v1`;
process.env.LLM_API_KEY = 'test-key';
process.env.LLM_MODEL = 'fake-model';
process.env.LLM_API = mode;
process.env.COMPOSIO_API_KEY = 'x';
process.env.ORGO_API_KEY = 'x';
process.env.SESSION_SECRET = 'x';

const { openResponseStream, createModelResponse } = await import('./llm.js');

const events: any[] = [];
for await (const ev of await openResponseStream({
  model: 'fake-model',
  input: [{ role: 'user', content: 'hi' }],
  tools: [{ type: 'function', name: 'do_it', parameters: { type: 'object' } }],
})) events.push(ev);
const completed = events.at(-1);
assert.equal(completed.type, 'response.completed');
const call = completed.response.output.find((o: any) => o.type === 'function_call');
assert.equal(call.name, 'do_it');
assert.equal(call.arguments, '{"a":1}');
assert.equal(events.filter((e) => e.type === 'response.output_text.delta').map((e) => e.delta).join(''), 'Hi');

const res = await createModelResponse({ model: 'fake-model', input: [{ role: 'user', content: 'hi' }] });
assert.equal(res.output_text, 'Hi there');
assert.equal(res.output[0].type, 'message');

if (mode === 'auto') assert.equal(responsesHits, 1, 'auto probes the Responses API once, then caches the fallback');
else assert.equal(responsesHits, 0, 'chat mode must never call the Responses API');

server.close();
console.log(`llm provider (${mode}): all checks passed`);
