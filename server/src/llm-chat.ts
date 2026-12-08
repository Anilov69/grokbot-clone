/**
 * Translation layer between the Responses API shapes the agent is written against
 * and the chat completions API that most OpenAI-compatible providers implement.
 *
 * The agent stores and replays Responses items (messages, function_call,
 * function_call_output, reasoning, compaction) and consumes streaming events.
 * These helpers convert history/tools to chat messages and turn a chat stream
 * back into the handful of Responses events the loop actually handles.
 */

export interface ChatCall {
  id: string;
  name: string;
  arguments: string;
}

/** Plain text of a Responses content value (string or content-part array). */
export function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : String(content);
  return content
    .map((p: any) => (p?.type === 'input_image' || p?.type === 'image_url' ? '[image]' : String(p?.text ?? p?.refusal ?? '')))
    .filter(Boolean)
    .join(' ');
}

/** Responses content parts -> chat content (string or text/image_url parts). */
export function toChatContent(content: any): any {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return String(content);
  const parts = content.map((p: any) => {
    if (p?.type === 'input_image' || p?.type === 'image_url') {
      const url = typeof p.image_url === 'string' ? p.image_url : p.image_url?.url;
      return { type: 'image_url', image_url: { url, ...(p.detail ? { detail: p.detail } : {}) } };
    }
    return { type: 'text', text: String(p?.text ?? p?.refusal ?? '') };
  });
  // Providers that only accept strings still work when there are no images.
  return parts.some((p) => p.type === 'image_url') ? parts : parts.map((p) => p.text).join('');
}

/**
 * Responses input items -> chat messages.
 * Consecutive function_call items are grouped into one assistant message's
 * tool_calls, and function_call_output becomes a tool message. Images returned
 * by a tool are attached as a following user message because tool messages are
 * text-only on most providers.
 */
export function toChatMessages(input: any[]): any[] {
  const out: any[] = [];
  for (const it of input ?? []) {
    if (it?.type === 'function_call') {
      const call = {
        id: it.call_id,
        type: 'function',
        function: { name: it.name, arguments: typeof it.arguments === 'string' ? it.arguments : JSON.stringify(it.arguments ?? {}) },
      };
      const last = out[out.length - 1];
      if (last?.role === 'assistant' && Array.isArray(last.tool_calls)) last.tool_calls.push(call);
      else out.push({ role: 'assistant', content: '', tool_calls: [call] });
      continue;
    }
    if (it?.type === 'function_call_output') {
      const parts = Array.isArray(it.output) ? it.output : null;
      const text = parts
        ? parts.filter((p: any) => p?.type === 'input_text').map((p: any) => String(p.text ?? '')).join('\n')
        : textOfContent(it.output);
      out.push({ role: 'tool', tool_call_id: it.call_id, content: text || '(no text output)' });
      const images = (parts ?? []).filter((p: any) => p?.type === 'input_image');
      if (images.length) {
        out.push({ role: 'user', content: images.map((p: any) => ({ type: 'image_url', image_url: { url: p.image_url, ...(p.detail ? { detail: p.detail } : {}) } })) });
      }
      continue;
    }
    // Reasoning and xAI compaction items have no chat equivalent.
    if (it?.type === 'reasoning' || it?.type === 'compaction') continue;
    if (it?.role) out.push({ role: it.role === 'developer' ? 'system' : it.role, content: toChatContent(it.content) });
  }
  return out;
}

/** Responses tool declarations -> chat tool declarations (built-in search tools are dropped). */
export function toChatTools(tools: any[] | undefined): any[] | undefined {
  const out = (tools ?? [])
    .filter((t: any) => t?.type === 'function' && t.name)
    .map((t: any) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  return out.length ? out : undefined;
}

export interface ChatBodyOptions {
  /** Fallback model name when the request does not carry one. */
  model: string;
  /** Forward reasoning effort as `reasoning_effort` (only providers that support it). */
  sendReasoning?: boolean;
  /** Stream the completion (default true). */
  stream?: boolean;
}

/** Responses request body -> chat completions request body. */
export function toChatBody(body: any, opts: ChatBodyOptions): any {
  const stream = opts.stream ?? true;
  const out: any = { model: body.model ?? opts.model, messages: toChatMessages(body.input ?? []), stream };
  if (stream) out.stream_options = { include_usage: true };
  const tools = toChatTools(body.tools);
  if (tools) out.tools = tools;
  if (opts.sendReasoning && body.reasoning?.effort) out.reasoning_effort = body.reasoning.effort;
  if (body.max_output_tokens) out.max_tokens = body.max_output_tokens;
  if (body.temperature !== undefined) out.temperature = body.temperature;
  const fmt = body.text?.format;
  if (fmt?.type === 'json_schema') {
    out.response_format = { type: 'json_schema', json_schema: { name: fmt.name ?? 'output', schema: fmt.schema, strict: !!fmt.strict } };
  }
  return out;
}

/** A non-streaming chat completion -> a Responses-like response object. */
export function responseFromChat(completion: any): any {
  const msg = completion?.choices?.[0]?.message ?? {};
  const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? textOfContent(msg.content) : '';
  const output: any[] = [];
  if (text) output.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
  for (const tc of msg.tool_calls ?? []) output.push({ type: 'function_call', call_id: tc.id, name: tc.function?.name, arguments: tc.function?.arguments ?? '{}' });
  return {
    id: completion?.id,
    object: 'response',
    status: 'completed',
    output,
    output_text: text,
    usage: completion?.usage ? { input_tokens: completion.usage.prompt_tokens ?? 0, output_tokens: completion.usage.completion_tokens ?? 0 } : undefined,
  };
}

/**
 * A streaming chat completion -> the Responses events the agent loop handles:
 * output_text deltas, one output_item.done per finished item, then response.completed
 * carrying the full output array (which is what the loop appends to history).
 */
export async function* chatEvents(stream: AsyncIterable<any>): AsyncGenerator<any> {
  let text = '';
  const calls = new Map<number, ChatCall>();
  let usage: any;
  for await (const chunk of stream) {
    if (chunk?.usage) usage = chunk.usage;
    const delta = chunk?.choices?.[0]?.delta;
    if (delta?.content) {
      text += delta.content;
      yield { type: 'response.output_text.delta', delta: delta.content };
    }
    for (const tc of delta?.tool_calls ?? []) {
      const i = tc.index ?? 0;
      const cur = calls.get(i) ?? { id: '', name: '', arguments: '' };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      if (tc.function?.arguments) cur.arguments += tc.function.arguments;
      calls.set(i, cur);
    }
  }
  const output: any[] = [];
  if (text) {
    const item = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] };
    output.push(item);
    yield { type: 'response.output_item.done', item };
  }
  for (const [i, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
    const item = { type: 'function_call', call_id: c.id || `call_${i}`, name: c.name, arguments: c.arguments || '{}' };
    output.push(item);
    yield { type: 'response.output_item.done', item };
  }
  yield {
    type: 'response.completed',
    response: {
      object: 'response',
      status: 'completed',
      output,
      output_text: text,
      usage: usage ? { input_tokens: usage.prompt_tokens ?? 0, output_tokens: usage.completion_tokens ?? 0 } : undefined,
    },
  };
}
