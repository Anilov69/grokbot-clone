import { useEffect, useState } from 'react';
import { configApi, type ProviderStatus, type ProviderTestResult } from '../../lib/configApi';

/** Quick fills for common OpenAI-compatible endpoints. The model name stays yours to type. */
const PRESETS = [
  { label: 'xAI', baseUrl: 'https://api.x.ai/v1' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1' },
];

type Api = ProviderStatus['api'];

/**
 * "Model & provider" section: point text work at any OpenAI-compatible endpoint
 * (base URL, model, key). The key is stored encrypted on the server and is never
 * sent back; leaving the field blank keeps the saved one.
 */
export function ModelProviderSection() {
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [api, setApi] = useState<Api>('auto');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | 'reset' | null>(null);
  const [test, setTest] = useState<ProviderTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = (s: ProviderStatus) => {
    setStatus(s);
    setBaseUrl(s.baseUrl);
    setModel(s.model);
    setApi(s.api);
  };

  useEffect(() => {
    configApi.provider().then(apply).catch((e) => setError((e as Error).message));
  }, []);

  const draft = () => ({ baseUrl, model, api, apiKey: apiKey.trim() || undefined });

  const save = async () => {
    setBusy('save'); setError(null); setTest(null);
    try { apply(await configApi.saveProvider(draft())); setApiKey(''); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };

  const runTest = async () => {
    setBusy('test'); setError(null); setTest(null);
    try { setTest(await configApi.testProvider(draft())); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };

  const reset = async () => {
    setBusy('reset'); setError(null); setTest(null);
    try { apply(await configApi.resetProvider()); setApiKey(''); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };

  return (
    <>
      <div className="app-settings__head">
        <h1>Model &amp; provider</h1>
        <p>Choose the OpenAI-compatible service your bots use for text work. Voice and computer features are unaffected.</p>
      </div>

      <section className="cfg-section">
        <div className="cfg-section__label">Active provider</div>
        <div className="cfg-card">
          <div className="cfg-row">
            <span className={`cfg-chip${status?.source === 'custom' ? '' : ' cfg-chip--muted'}`}>
              {status ? (status.source === 'custom' ? 'Your settings' : status.source === 'custom-error' ? 'Needs attention' : 'Server default') : 'Loading…'}
            </span>
            <div className="cfg-row__text">
              <div className="cfg-row__title">{status?.isXai ? 'xAI' : status ? new URL(status.baseUrl).host : '…'}</div>
              <div className="cfg-row__sub">
                {status ? `${status.model} · key ${status.hasKey ? `saved${status.keyHint ? ` (${status.keyHint})` : ''}` : 'not set'}` : ''}
              </div>
            </div>
          </div>
          {status?.error && (
            <div className="cfg-error" style={{ padding: '0 12px 10px' }}>{status.error}</div>
          )}
          {status && status.source === 'env' && (
            <div className="cfg-row__sub" style={{ padding: '0 12px 10px' }}>
              Server default: {status.env.baseUrl} · {status.env.model}
            </div>
          )}
        </div>
      </section>

      <section className="cfg-section">
        <div className="cfg-section__label">Connection</div>
        <div className="cfg-field">
          <label className="cfg-field__label" htmlFor="provider-url">Base URL</label>
          <input id="provider-url" className="text-input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.x.ai/v1" spellCheck={false} autoCapitalize="off" autoCorrect="off" inputMode="url" />
          <div className="cfg-field__hint">The endpoint root, usually ending in /v1. Plain http works only for a provider on your own machine or LAN.</div>
          <div className="provider-presets">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" className="cfg-btn cfg-btn--secondary" onClick={() => setBaseUrl(p.baseUrl)}>{p.label}</button>
            ))}
          </div>
        </div>

        <div className="cfg-field">
          <label className="cfg-field__label" htmlFor="provider-model">Model</label>
          <input id="provider-model" className="text-input" value={model} onChange={(e) => setModel(e.target.value)} placeholder="grok-4.7" spellCheck={false} autoCapitalize="off" autoCorrect="off" />
          <div className="cfg-field__hint">The exact model name the provider expects.</div>
        </div>

        <div className="cfg-field">
          <label className="cfg-field__label" htmlFor="provider-key">API key</label>
          <input id="provider-key" className="text-input" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            placeholder={status?.hasKey ? `Saved${status.keyHint ? ` (${status.keyHint})` : ''} - leave blank to keep it` : 'Paste your key'} autoComplete="off" spellCheck={false} />
          <div className="cfg-field__hint">Stored encrypted on the server and never shown again. Some local providers accept any value.</div>
        </div>

        <div className="cfg-field">
          <span className="cfg-field__label">API style</span>
          <div className="cfg-seg" role="radiogroup" aria-label="API style">
            {(['auto', 'responses', 'chat'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={api === v} className={api === v ? 'is-active' : ''} onClick={() => setApi(v)}>
                {v === 'auto' ? 'Auto' : v === 'responses' ? 'Responses' : 'Chat completions'}
              </button>
            ))}
          </div>
          <div className="cfg-field__hint">Auto tries the Responses API and falls back to chat completions, which almost every provider supports.</div>
        </div>

        {error && <div className="cfg-error">{error}</div>}
        {test && (
          <div className={test.ok ? 'provider-test is-ok' : 'cfg-error'} role="status">
            {test.ok ? `Connection works - ${test.model} answered in ${test.latencyMs} ms.` : `Connection failed: ${test.error}`}
          </div>
        )}

        <div className="provider-actions">
          <button type="button" className="cfg-btn cfg-btn--primary" disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          <button type="button" className="cfg-btn cfg-btn--secondary" disabled={!!busy} onClick={runTest}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
          {status?.source === 'custom' && (
            <button type="button" className="cfg-btn cfg-btn--ghost-danger" disabled={!!busy} onClick={reset}>{busy === 'reset' ? 'Resetting…' : 'Reset to server default'}</button>
          )}
        </div>
      </section>
    </>
  );
}
