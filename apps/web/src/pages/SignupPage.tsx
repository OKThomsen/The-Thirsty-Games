import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { ApiError } from '../api';
import { useSession, useSignup } from '../auth';
import { errorText } from '../format';

export function SignupPage() {
  const session = useSession();
  const signup = useSignup();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  if (session) return <Navigate to="/" replace />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    signup.mutate({ username, displayName, password });
  };
  const code = signup.error instanceof ApiError ? signup.error.code : undefined;
  return (
    <main className="auth-page">
      <h1 className="title">I volunteer as tribute</h1>
      <form className="card form" onSubmit={submit}>
        <label>
          Name (shown in the game)
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={40}
            required
          />
        </label>
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            pattern="[A-Za-z0-9_.\-]{2,40}"
            title="2–40 letters, digits, _ . or -"
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password (at least 8 characters)
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            autoComplete="new-password"
            required
          />
        </label>
        {signup.isError && (
          <p className="error">{(code && errorText[code]) ?? 'Sign-up failed.'}</p>
        )}
        <button className="primary" disabled={signup.isPending}>
          Sign up
        </button>
        <p className="muted">
          Already a tribute? <Link to="/login">Log in</Link>
        </p>
      </form>
    </main>
  );
}
