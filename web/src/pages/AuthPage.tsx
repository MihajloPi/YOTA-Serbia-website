import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useApp } from '../lib/state';

export function AuthPage() {
  const { user, setUser } = useApp();
  const [params] = useSearchParams();
  const [register, setRegister] = useState(params.get('register') === '1');
  const [callsign, setCallsign] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  if (user) return <Navigate to="/calendar" replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = register ? await api.register(callsign, password, email) : await api.login(callsign, password);
      setUser(r.user);
      nav('/calendar');
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : 'Something went wrong.');
      setBusy(false);
    }
  }
  return (
    <div className="container" style={{ maxWidth: 460 }}>
      <div className="card">
        <h1 style={{ fontSize: '2rem' }}>{register ? 'Create account' : 'Log in'}</h1>
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="callsign">Callsign</label>
            <input id="callsign" value={callsign} onChange={(e) => setCallsign(e.target.value)} autoComplete="username" autoCapitalize="characters" spellCheck={false} required placeholder="YU1ABC" />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 8 : undefined} required />
            {register && <p className="hint">At least 8 characters.</p>}
          </div>
          {register && (
            <div className="field">
              <label htmlFor="email">Email (optional)</label>
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <p className="hint">Only used by the admins to contact you.</p>
            </div>
          )}
          {err && <div className="alert error" role="alert">{err}</div>}
          <button className="btn primary" style={{ width: '100%' }} disabled={busy}>{busy ? 'Please wait...' : register ? 'Create account' : 'Log in'}</button>
        </form>
        <p style={{ marginBottom: 0 }}>
          <button className="btn small" type="button" onClick={() => { setRegister(!register); setErr(null); }}>
            {register ? 'I already have an account' : 'New here? Create an account'}
          </button>
        </p>
      </div>
    </div>
  );
}
