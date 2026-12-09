import { NavLink, Link, useNavigate } from 'react-router-dom';
import { useApp, useNow } from '../lib/state';
import { api } from '../lib/api';
import { BrandMark } from '../theme';

export function Header() {
  const { user, setUser, tzMode, setTzMode, localTz, connected, config } = useApp();
  const nav = useNavigate();
  const now = useNow(1000);
  const d = new Date(now);
  const utc = d.toISOString().slice(11, 19);
  async function logout() { await api.logout(); setUser(null); nav('/'); }
  return (
    <header className="site-header">
      <div className="container">
        <Link to="/" className="brand">
          <BrandMark />
          <span>YOTA Serbia<small>{config ? `${config.callsigns.join(' / ')}` : 'Scheduler'}</small></span>
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/">Home</NavLink>
          <NavLink to="/calendar">Calendar</NavLink>
          {user && <NavLink to="/my-slots">My slots</NavLink>}
          {user?.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
          {user ? (
            <button className="linklike" onClick={logout}>Log out ({user.callsign})</button>
          ) : (
            <NavLink to="/login">Log in</NavLink>
          )}
        </nav>
        <div className="row" style={{ width: '100%', justifyContent: 'space-between' }}>
          <span className="clock" title="Current UTC time"><b>{utc}</b> UTC</span>
          <div className="seg" role="group" aria-label={`Time display. Local zone is ${localTz}`}>
            <button aria-pressed={tzMode === 'utc'} onClick={() => setTzMode('utc')}>UTC</button>
            <button aria-pressed={tzMode === 'local'} onClick={() => setTzMode('local')} title={localTz}>Local</button>
          </div>
          <span className="pill" title={connected ? 'Live updates connected' : 'Reconnecting...'}>
            <span className={`dot${connected ? ' live' : ''}`} />{connected ? 'Live' : 'Offline'}
          </span>
        </div>
      </div>
    </header>
  );
}
