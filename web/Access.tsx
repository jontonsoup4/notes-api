import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import notebook from './notebook.svg';

type Props = {
  submit: (email: string, password: string, register: boolean) => void;
  error: string;
  busy: boolean;
};
export function Access({ submit, error, busy }: Props) {
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [visible, setVisible] = useState(false);
  return (
    <main className="welcome">
      <section className="access">
        <div className="art">
          <img src={notebook} alt="" />
          <h1>
            A shared space
            <br />
            for team notes<span>.</span>
          </h1>
          <p>Write together, track changes, and bring back earlier drafts.</p>
        </div>
        <form
          className="credentials"
          onSubmit={(e) => {
            e.preventDefault();
            submit(email, String(new FormData(e.currentTarget).get('password')), register);
          }}
        >
          <h2>{register ? 'Create account' : 'Welcome back'}</h2>
          <p>{register ? 'Register to start a team or join one.' : 'Sign in to your workspace.'}</p>
          <label>
            Email address
            <span className="input">
              <Mail />
              <input
                required
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </span>
          </label>
          <label>
            Password
            <span className="input">
              <LockKeyhole />
              <input
                required
                name="password"
                autoComplete={register ? 'new-password' : 'current-password'}
                type={visible ? 'text' : 'password'}
                placeholder={register ? 'At least 10 characters' : 'Enter your password'}
              />
              <button
                type="button"
                aria-label={visible ? 'Hide password' : 'Show password'}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </span>
          </label>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button className="primary" disabled={busy}>
            {register ? 'Create account' : 'Sign in'}
            <ArrowRight />
          </button>
          <div className="switch">
            {register ? 'Already registered?' : 'New to Folio?'}{' '}
            <button type="button" className="link" onClick={() => setRegister(!register)}>
              {register ? 'Sign in' : 'Create account'}
            </button>
          </div>
          {!register && (
            <div className="accounts">
              <small>Demo accounts</small>
              <div className="row">
                {['Ada', 'Ben', 'Cam'].map((name, i) => {
                  const address = name.toLowerCase() + '@example.com';
                  return (
                    <button
                      type="button"
                      key={name}
                      title={address}
                      aria-pressed={email === address}
                      onClick={() => setEmail(address)}
                    >
                      <span className={'avatar tone' + i}>{name[0]}</span>
                      {name}
                    </button>
                  );
                })}
              </div>
              <p>
                Use <code>DEMO_PASSWORD</code> from the <code>.env</code> used for seeding.
              </p>
            </div>
          )}
        </form>
      </section>
    </main>
  );
}
