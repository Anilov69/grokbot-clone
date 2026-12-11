function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

/** First non-empty value among the given env names. */
function pick(...names: string[]): string | undefined {
  for (const n of names) if (process.env[n]) return process.env[n];
  return undefined;
}

// The text agent runs on any OpenAI-compatible provider. LLM_* wins; the old
// XAI_* names still work so existing deployments keep running unchanged.
// Optional: a user can sign in and set the provider from the app instead.
const llmApiKey = pick('LLM_API_KEY', 'XAI_API_KEY') ?? '';
const llmModel = pick('LLM_MODEL', 'XAI_MODEL') ?? 'grok-4.7';
const llmBaseUrl = (process.env.LLM_BASE_URL ?? 'https://api.x.ai/v1').replace(/\/+$/, '');
function isXaiHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'x.ai' || host.endsWith('.x.ai');
  } catch {
    return false;
  }
}
const llmApiEnv = process.env.LLM_API;
const llmApi: 'responses' | 'chat' | 'auto' =
  llmApiEnv === 'chat' || llmApiEnv === 'auto' || llmApiEnv === 'responses' ? llmApiEnv : process.env.LLM_BASE_URL ? 'auto' : 'responses';

if (!process.env.XAI_API_KEY && !isXaiHost(llmBaseUrl)) {
  console.warn(
    '[env] XAI_API_KEY is not set while the text provider is not xAI: voice, X search and server-side compaction ' +
      'will call api.x.ai with the LLM key and may fail. Set XAI_API_KEY to enable those features.',
  );
}

/** Root for runtime data (db, library, profiles, MCP config, local desktop state). */
const dataDir = (process.env.GROKBOT_DATA_DIR ?? new URL('../../data', import.meta.url).pathname).replace(/\/+$/, '');

export const env = {
  dataDir,
  /** Bind address; 0.0.0.0 by default so phones on the LAN can connect. */
  host: process.env.HOST ?? '0.0.0.0',
  port: Number(process.env.PORT ?? 8787),
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  /** Public URL of this server, used for OAuth callbacks. */
  serverUrl: process.env.SERVER_URL ?? `http://localhost:${process.env.PORT ?? 8787}`,
  /** OpenAI-compatible provider for the text agent (default: xAI). */
  llmBaseUrl,
  llmApiKey,
  llmModel,
  /** 'responses' (xAI/OpenAI style), 'chat' (chat completions only), or 'auto' (try responses, fall back). */
  llmApi,
  /** Allow a provider on this machine (e.g. Ollama at http://localhost:11434). */
  llmAllowLocalProvider: process.env.LLM_ALLOW_LOCAL_PROVIDER !== '0',
  /** Allow a provider on the LAN / any private address. Off by default (SSRF guard). */
  llmAllowPrivateProviderUrls: process.env.LLM_ALLOW_PRIVATE_PROVIDER_URLS === '1',
  /** Forward reasoning effort to non-xAI providers as `reasoning_effort`. */
  llmSendReasoning: process.env.LLM_SEND_REASONING === '1',
  /** Built-in search tools to send: 'xai', 'openai' (web search only) or 'none'; default xAI-only on api.x.ai. */
  llmSearch: (() => {
    const v = process.env.LLM_SEARCH;
    return v === 'xai' || v === 'openai' || v === 'none' ? v : undefined;
  })() as 'xai' | 'openai' | 'none' | undefined,
  /** xAI key for voice, web/X search and server-side compaction; falls back to the LLM key. */
  xaiKey: process.env.XAI_API_KEY ?? llmApiKey,
  xaiModel: pick('XAI_MODEL', 'LLM_MODEL') ?? 'grok-4.7',
  // Optional: without it the app runs fully, only Composio-powered apps/triggers are off.
  composioKey: process.env.COMPOSIO_API_KEY ?? '',
  orgoKey: process.env.ORGO_API_KEY ?? '',
  /** 'orgo' (hosted, paid) or 'local' (Docker on this machine, free). */
  computerRuntime: process.env.COMPUTER_RUNTIME === 'local' ? 'local' : 'orgo',
  /** Orgo workspace that holds every user's box. */
  orgoWorkspaceId: process.env.ORGO_WORKSPACE_ID ?? '',
  /** Orgo box size for new users. */
  orgoRamGb: Number(process.env.ORGO_RAM_GB ?? 8),
  orgoCpu: Number(process.env.ORGO_CPU ?? 2),
  orgoResolution: process.env.ORGO_RESOLUTION ?? '1280x800x24',
  sessionSecret: req('SESSION_SECRET'),
  devLogin: process.env.DEV_LOGIN === '1',
  dbPath: process.env.DB_PATH ?? `${dataDir}/grokbot.db`,
};
