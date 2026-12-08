/**
 * The one place the server talks to its language model provider.
 *
 * Any OpenAI-compatible endpoint works. The active provider comes from the
 * user's settings (provider.ts) or, when they have none, from LLM_BASE_URL /
 * LLM_API_KEY / LLM_MODEL. xAI remains the default (and is the only provider
 * with voice, web/X search tools and server-side compaction). Providers that
 * only offer /chat/completions are supported through the translation in
 * llm-chat.ts.
 */
import { env } from './env.js';
import { chatEvents, responseFromChat, toChatBody } from './llm-chat.js';
import { currentProvider, isXaiUrl, providerClient, type ProviderConfig } from './provider.js';

/** Default model from the environment; jobs use currentModel() instead. */
export const llmModel = env.llmModel;

/** Model the current job should call. */
export function currentModel(): string {
  return currentProvider().model;
}

// Whether a provider implements the Responses API is probed once per base URL
// and remembered for the life of the process, so a chat-completions-only
// provider pays one failed request rather than one per turn.
const responsesSupport = new Map<string, boolean>();

const probeKey = (cfg: ProviderConfig) => `${cfg.baseUrl}\u0000${cfg.api}`;

function supportsResponses(cfg: ProviderConfig): boolean | undefined {
  if (cfg.api === 'chat') return false;
  if (cfg.api === 'responses') return true;
  return responsesSupport.get(probeKey(cfg));
}

/** True when the active provider is xAI itself. */
export function isXaiProvider(): boolean {
  return isXaiUrl(currentProvider().baseUrl);
}

/** Built-in search tools the provider understands (LLM_SEARCH overrides the default). */
export function providerSearchTools(): any[] {
  const mode = env.llmSearch ?? (isXaiProvider() ? 'xai' : 'none');
  if (mode === 'none') return [];
  // x_search exists only on xAI; web_search is also understood by OpenAI Responses.
  if (mode === 'xai') return isXaiProvider() ? [{ type: 'web_search' }, { type: 'x_search' }] : [{ type: 'web_search' }];
  return [{ type: 'web_search' }];
}

/** True when an error means the provider does not implement the Responses API. */
function unsupportedEndpoint(e: any): boolean {
  const status = e?.status;
  if (status === 404 || status === 405) return true;
  return status === 400 && /unknown|unsupported|not found|invalid url|responses/i.test(String(e?.message ?? ''));
}

function chatRequest(body: any, opts: { stream: boolean; signal?: AbortSignal }) {
  return providerClient().chat.completions.create(
    toChatBody(body, { model: currentModel(), sendReasoning: env.llmSendReasoning, stream: opts.stream }),
    { signal: opts.signal },
  );
}

/**
 * Open a streaming model response. Returns an async iterable of Responses-style
 * events, whichever API the provider actually implements.
 */
export async function openResponseStream(body: any, opts: { signal?: AbortSignal } = {}): Promise<AsyncIterable<any>> {
  const cfg = currentProvider();
  if (supportsResponses(cfg) === false) return chatEvents((await chatRequest(body, { stream: true, signal: opts.signal })) as any);
  try {
    const stream = (await providerClient(cfg).responses.create(body, { signal: opts.signal })) as any;
    responsesSupport.set(probeKey(cfg), true);
    return stream;
  } catch (e) {
    if (cfg.api === 'auto' && unsupportedEndpoint(e)) {
      responsesSupport.set(probeKey(cfg), false);
      console.warn(`[llm] ${cfg.baseUrl} does not support the Responses API; using chat completions`);
      return chatEvents((await chatRequest(body, { stream: true, signal: opts.signal })) as any);
    }
    throw e;
  }
}

/**
 * Non-streaming model call (memory summaries and consolidation). Returns a
 * Responses-like object with `output_text` and `output`.
 */
export async function createModelResponse(body: any, opts: { signal?: AbortSignal } = {}): Promise<any> {
  const cfg = currentProvider();
  if (supportsResponses(cfg) === false) return responseFromChat(await chatRequest(body, { stream: false, signal: opts.signal }));
  try {
    const res = await providerClient(cfg).responses.create(body, { signal: opts.signal });
    responsesSupport.set(probeKey(cfg), true);
    return res;
  } catch (e) {
    if (cfg.api === 'auto' && unsupportedEndpoint(e)) {
      responsesSupport.set(probeKey(cfg), false);
      console.warn(`[llm] ${cfg.baseUrl} does not support the Responses API; using chat completions`);
      return responseFromChat(await chatRequest(body, { stream: false, signal: opts.signal }));
    }
    throw e;
  }
}
