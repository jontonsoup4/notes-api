import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Layers, LogOut } from 'lucide-react';
import { Modal } from './Controls';
import { Access } from './Access';
import { Inspector } from './Inspector';
import { Workspace } from './Workspace';
import { ApiError, client, type Entry, type User } from './api';
import './styles.css';

function App() {
  const [user, setUser] = useState<User>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [expired, setExpired] = useState(false);
  const [online, setOnline] = useState<boolean>();
  const [log, setLog] = useState<Entry[]>([]);
  const [tested, setTested] = useState(new Set<string>());

  const call = client((entry) => {
    setOnline(!!entry.status);
    setLog((old) => [entry, ...old].slice(0, 25));
    if (entry.status >= 200 && entry.status < 300) setTested((old) => new Set(old).add(entry.key));
  });
  function logout() {
    sessionStorage.removeItem('folio-session');
    setLog([]);
    setExpired(false);
    setUser(undefined);
    setDirty(false);
    setError('');
  }
  function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    void action()
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'UNAUTHORIZED') {
          if (dirty) {
            setExpired(true);
            return;
          }
          logout();
        }
        setError(err instanceof Error ? err.message : 'Request failed');
      })
      .finally(() => setBusy(false));
  }
  function check() {
    void call('health').catch(() => {
      /* The badge and inspector show connection failures. */
    });
  }
  async function identify() {
    setUser((await call('me')).data);
  }
  function authenticate(email: string, password: string, register: boolean) {
    run(async () => {
      const body = { email, password };
      if (register) await call('register', { body });
      const login = await call('login', { body });
      sessionStorage.setItem('folio-session', login.data.token);
      await identify();
      setExpired(false);
    });
  }
  useEffect(() => {
    check();
    if (sessionStorage.getItem('folio-session')) run(identify);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  return (
    <>
      <header className="top row">
        <div className="brand">
          <span>
            <Layers size={22} />
          </span>
          Folio
        </div>
        <span className="product">Notes API</span>
        <button
          className={'health push ' + (online === false ? 'down' : '')}
          title="Check API health"
          onClick={check}
        >
          <Activity />
          {online === undefined ? 'Checking API' : online ? 'API connected' : 'API offline'}
        </button>
        {user && (
          <>
            <button
              disabled={busy}
              title="Refresh profile"
              className="who"
              onClick={() => run(identify)}
            >
              <span className="avatar">{user.email[0].toUpperCase()}</span>
              <span>{user.email}</span>
            </button>
            <button
              aria-label="Sign out"
              title="Sign out"
              disabled={busy}
              onClick={() => {
                if (!dirty || confirm('Discard your draft and sign out?')) logout();
              }}
            >
              <LogOut />
            </button>
          </>
        )}
      </header>
      {user ? (
        <Workspace
          {...{ call, user, run, dirty, setDirty, busy, error }}
          clearError={() => setError('')}
        />
      ) : (
        <Access submit={authenticate} error={error} busy={busy} />
      )}
      {expired && user && (
        <Modal title="Session expired" busy={busy} close={() => setExpired(false)}>
          <p>Your draft is still open. Sign in as {user.email}, then save again.</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              authenticate(
                user.email,
                String(new FormData(event.currentTarget).get('password')),
                false,
              );
            }}
          >
            <input type="hidden" name="email" autoComplete="username" value={user.email} />
            <label>
              Password
              <input type="password" required name="password" autoComplete="current-password" />
            </label>
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            <button className="primary">Sign in</button>
          </form>
        </Modal>
      )}
      <Inspector
        key={user?.id}
        {...{ log, tested, check }}
        clear={() => {
          setLog([]);
          setTested(new Set());
        }}
      />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
