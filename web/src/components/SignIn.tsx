import { useState } from 'react';
import { BotAvatar } from '../avatar/BotAvatar';
import { api } from '../lib/api';
import { useStore } from '../store';
import { TrafficLights } from './Sidebar';

/**
 * Sign-in card. Email + password is always available (no emailed code, no
 * third-party setup); Google and the dev sign-in appear only when the server
 * has them enabled.
 */
export function SignIn() {
  const devLogin = useStore((s) => s.devLogin);
  const googleLogin = useStore((s) => s.googleLogin);
  const checkAuth = useStore((s) => s.checkAuth);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [devEmail, setDevEmail] = useState('');
  const [devName, setDevName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => (new URLSearchParams(location.search).get('login') === 'failed' ? 'Sign-in didn’t finish. Try again.' : null));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.includes('@')) { setError('Enter an email address.'); return; }
    if (password.length < 8) { setError('Use a password with at least 8 characters.'); return; }
    setBusy(true); setError(null);
    try {
      if (mode === 'register') await api.register(email.trim(), password, name.trim() || undefined);
      else await api.passwordLogin(email.trim(), password);
      await checkAuth();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const dev = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devEmail.includes('@')) { setError('Enter an email address'); return; }
    setBusy(true); setError(null);
    try { await api.devLogin(devEmail.trim(), devName.trim() || undefined); await checkAuth(); } catch (err) { setError((err as Error).message); setBusy(false); }
  };

  return (
    <div className="signin">
      <div className="signin__chrome"><TrafficLights /></div>
      <div className="signin__card">
        <div className="signin__hero">
          <BotAvatar shape="blob" color="black" size={84} />
        </div>
        <h1 className="signin__title">Grokbot</h1>
        <p className="signin__sub">AI teammates with their own computers. Hand them a task and they get it done.</p>

        {googleLogin && (
          <a className="btn btn--primary signin__google" href="/api/auth/google/start">
            <GoogleG /> Sign in with Google
          </a>
        )}
        {googleLogin && <div className="signin__divider"><span>or</span></div>}

        <form className="signin__dev" onSubmit={submit}>
          <div className="signin__tabs" role="tablist" aria-label="Sign in or create an account">
            <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'is-active' : ''} onClick={() => { setMode('login'); setError(null); }}>Sign in</button>
            <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'is-active' : ''} onClick={() => { setMode('register'); setError(null); }}>Create account</button>
          </div>
          <input className="text-input" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" autoComplete="email" spellCheck={false} autoCapitalize="off" />
          {mode === 'register' && (
            <input className="text-input" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" autoComplete="name" />
          )}
          <input className="text-input" type="password" placeholder={mode === 'register' ? 'Choose a password (8+ characters)' : 'Password'} value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} />
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'}
          </button>
        </form>

        {devLogin && (
          <form className="signin__dev" onSubmit={dev}>
            <div className="signin__divider"><span>Dev sign-in</span></div>
            <input className="text-input" type="email" placeholder="Email" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} aria-label="Dev email" />
            <input className="text-input" placeholder="Name (optional)" value={devName} onChange={(e) => setDevName(e.target.value)} aria-label="Dev name" />
            <button type="submit" className="btn btn--secondary" disabled={busy}>{busy ? 'Signing in…' : 'Continue with email'}</button>
          </form>
        )}
        {error && <div className="card__error signin__error">{error}</div>}
        <p className="signin__foot">Open source. Not affiliated with xAI.</p>
      </div>
    </div>
  );
}

function GoogleG() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
