import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { ApiError } from '../api';
import { useLogin, useSession } from '../auth';
import { errorText } from '../format';

export function LoginPage() {
  const session = useSession();
  const login = useLogin();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  if (session) return <Navigate to={session.role === 'gamemaster' ? '/gm' : '/'} replace />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate({ username, password });
  };
  const code = login.error instanceof ApiError ? login.error.code : undefined;
  return (
    <main className="auth-page">
      <h1 className="title">The Thirsty Games</h1>
      <p className="tagline">May the odds be ever in your favour.</p>
      <form className="card form" onSubmit={submit}>
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {login.isError && <p className="error">{(code && errorText[code]) ?? 'Login failed.'}</p>}
        <button className="primary" disabled={login.isPending}>
          Log in
        </button>
        <p className="muted">
          New tribute? <Link to="/signup">Volunteer here</Link>
        </p>
        <p className="muted small">
          <Link to="/games">← Past games and arenas</Link>
        </p>
      </form>
    </main>
  );
}
