import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api';
import type { GameSummary } from '../../types';
import { NewGameForm } from './NewGameForm';

export function GamesPage() {
  const games = useQuery({ queryKey: ['games'], queryFn: () => api<GameSummary[]>('/games') });
  const [creating, setCreating] = useState(false);

  return (
    <main className="page">
      <h1>Games</h1>
      {creating ? (
        <NewGameForm onClose={() => setCreating(false)} />
      ) : (
        <button className="primary" onClick={() => setCreating(true)}>
          ＋ New game
        </button>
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
