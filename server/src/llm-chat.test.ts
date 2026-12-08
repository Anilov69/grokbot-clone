/**
 * Adapter checks for the OpenAI-compatible provider layer.
 * Run with `npm run test:llm -w server` (tsx, no env or network needed).
 */
import assert from 'node:assert/strict';
import { chatEvents, responseFromChat, toChatBody, toChatMessages, toChatTools } from './llm-chat.js';

// --- history conversion ---
const messages = toChatMessages([
  { role: 'user', content: [{ type: 'input_text', text: 'look at this' }, { type: 'input_image', image_url: 'data:image/png;base64,AAA', detail: 'high' }] },
  { type: 'reasoning', encrypted_content: 'blob' },
  { type: 'function_call', call_id: 'c1', name: 'computer_click', arguments: '{"x":1}' },
  { type: 'function_call', call_id: 'c2', name: 'computer_type', arguments: '{"text":"hi"}' },
  { type: 'function_call_output', call_id: 'c1', output: [{ type: 'input_text', text: 'clicked' }, { type: 'input_image', image_url: 'data:image/png;base64,BBB' }] },
  { type: 'function_call_output', call_id: 'c2', output: 'typed' },
  { type: 'compaction', encrypted_content: 'blob' },
  { role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
]);
assert.equal(messages[0].role, 'user');
assert.ok(Array.isArray(messages[0].content));
assert.equal(messages[0].content[1].type, 'image_url');
assert.equal(messages[1].role, 'assistant');
assert.equal(messages[1].tool_calls.length, 2);
assert.equal(messages[1].tool_calls[1].function.name, 'computer_type');
assert.equal(messages[2].role, 'tool');
assert.equal(messages[2].tool_call_id, 'c1');
assert.equal(messages[2].content, 'clicked');
assert.equal(messages[3].role, 'user'); // image from the tool becomes a user message
assert.equal(messages[3].content[0].type, 'image_url');
assert.equal(messages[4].role, 'tool');
assert.equal(messages[5].role, 'assistant');

// --- tools ---
const tools = toChatTools([
  { type: 'function', name: 'a', description: 'A', parameters: { type: 'object' } },
  { type: 'web_search' },
  { type: 'x_search' },
]);
assert.equal(tools?.length, 1);
assert.equal(tools?.[0].function.name, 'a');
assert.equal(toChatTools([]), undefined);

// --- request body ---
const body = toChatBody(
  {
    model: 'm',
    input: [{ role: 'user', content: 'hi' }],
    tools: [{ type: 'function', name: 'a', parameters: {} }],
    reasoning: { effort: 'high' },
    text: { format: { type: 'json_schema', name: 'out', schema: { type: 'object' }, strict: true } },
  },
  { model: 'fallback', sendReasoning: true },
);
assert.equal(body.model, 'm');
assert.equal(body.stream, true);
assert.equal(body.reasoning_effort, 'high');
assert.equal(body.response_format.json_schema.name, 'out');
assert.ok(body.tools);
const bodyNoReason = toChatBody({ input: [], reasoning: { effort: 'high' } }, { model: 'fallback' });
assert.equal(bodyNoReason.reasoning_effort, undefined);
assert.equal(bodyNoReason.model, 'fallback');
const bodyNoStream = toChatBody({ input: [] }, { model: 'm', stream: false });
assert.equal(bodyNoStream.stream, false);
assert.equal(bodyNoStream.stream_options, undefined);

// --- non-streaming response ---
const response = responseFromChat({
  id: 'r1',
  choices: [{ message: { content: 'hello', tool_calls: [{ id: 'c9', function: { name: 'a', arguments: '{}' } }] } }],
  usage: { prompt_tokens: 5, completion_tokens: 2 },
});
assert.equal(response.output_text, 'hello');
assert.deepEqual(response.output.map((o: any) => o.type), ['message', 'function_call']);
assert.equal(response.usage.input_tokens, 5);

// --- streaming events ---
async function* chunks() {
  yield { choices: [{ delta: { content: 'Hel' } }] };
  yield { choices: [{ delta: { content: 'lo' } }] };
  yield { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'do', arguments: '{"a":' } }] } }] };
  yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] } }] };
  yield { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 7, completion_tokens: 3 } };
}
const events: any[] = [];
for await (const ev of chatEvents(chunks())) events.push(ev);
const deltas = events.filter((e) => e.type === 'response.output_text.delta').map((e) => e.delta).join('');
assert.equal(deltas, 'Hello');
const done = events.filter((e) => e.type === 'response.output_item.done').map((e) => e.item);
assert.equal(done[0].type, 'message');
assert.equal(done[0].content[0].text, 'Hello');
assert.equal(done[1].type, 'function_call');
assert.equal(done[1].call_id, 'call_1');
assert.equal(done[1].arguments, '{"a":1}');
const completed = events.at(-1);
assert.equal(completed.type, 'response.completed');
assert.deepEqual(completed.response.output.map((o: any) => o.type), ['message', 'function_call']);
assert.equal(completed.response.usage.input_tokens, 7);

console.log('llm-chat adapter: all checks passed');
