import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../api';
import type { ArenaSummary, GameSummary } from '../../types';

export function GamesPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const games = useQuery({ queryKey: ['games'], queryFn: () => api<GameSummary[]>('/games') });
  const arenas = useQuery({ queryKey: ['arenas'], queryFn: () => api<ArenaSummary[]>('/arenas') });
  const [name, setName] = useState('');
  const [arenaId, setArenaId] = useState('');
  const [testMode, setTestMode] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      api<{ id: number }>('/games', {
        method: 'POST',
        body: { name, arenaId: Number(arenaId), testMode },
      }),
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      void navigate(`/gm/games/${id}`);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };

  return (
    <main className="page">
      <h1>Games</h1>
      <form className="card form row" onSubmit={submit}>
        <input
          placeholder="Game name, e.g. The 1st Thirsty Games"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <select value={arenaId} onChange={(e) => setArenaId(e.target.value)} required>
          <option value="">Choose arena…</option>
          {arenas.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.hotspotCount} bars)
            </option>
          ))}
        </select>
        <label className="row small" title="Players can set their location by clicking the map">
          <input
            type="checkbox"
            checked={testMode}
            onChange={(e) => setTestMode(e.target.checked)}
          />
          🧪 Testing mode
        </label>
        <button className="primary" disabled={create.isPending}>
          New game
        </button>
      </form>
      {arenas.data?.length === 0 && (
        <p className="muted">
          No arenas yet. <Link to="/gm/arenas/new">Design one first.</Link>
        </p>
      )}
      <ul className="list">
        {games.data?.map((g) => (
          <li key={g.id}>
            <Link to={`/gm/games/${g.id}`}>{g.name}</Link>
            <span className={`badge status-${g.status}`}>{g.status}</span>
            {g.testMode && <span className="badge">🧪 test</span>}
            <span className="muted">{g.tributeCount} tributes</span>
          </li>
        ))}
        {games.data?.length === 0 && <li className="muted">No games yet.</li>}
      </ul>
    </main>
  );
}
