import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../../api';
import { errorText } from '../../format';
import type { ArenaSummary, UserAccount } from '../../types';

const MAX_RESULTS = 8;

/** Whether any word of the name (or the username) starts with the query: "jo" finds "Martin Johansen". */
export function matchesName(user: Pick<UserAccount, 'displayName' | 'username'>, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const words = `${user.displayName} ${user.username}`.toLowerCase().split(/[\s._-]+/);
  const full = user.displayName.toLowerCase();
  return full.startsWith(q) || words.some((w) => w.startsWith(q));
}

/**
 * Live search over the approved players: type part of a first or last name and pick from the list
 * (Enter takes the first). Players already in another unfinished game can't be added.
 */
function PlayerSearch({
  users,
  chosen,
  onAdd,
}: {
  users: UserAccount[];
  chosen: number[];
  onAdd: (user: UserAccount) => void;
}) {
  const [query, setQuery] = useState('');
  const results = users
    .filter((u) => u.status === 'active' && !chosen.includes(u.id) && matchesName(u, query))
    .slice(0, MAX_RESULTS);
  const free = results.filter((u) => !u.inGame);
  const pick = (user: UserAccount) => {
    onAdd(user);
    setQuery('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (free[0]) pick(free[0]);
  };
  return (
    <div className="player-search">
      <input
        type="search"
        placeholder="Add a player: type a first or last name"
        aria-label="Add a player"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {query.trim() && (
        <ul className="search-results">
          {results.map((u) => (
            <li key={u.id}>
              <button type="button" disabled={!!u.inGame} onClick={() => pick(u)}>
                {u.displayName} <span className="muted small">@{u.username}</span>
                {u.inGame && <span className="muted small"> · in {u.inGame}</span>}
              </button>
            </li>
          ))}
          {results.length === 0 && (
            <li className="muted small">No approved player by that name.</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Name the game, choose the arena, add the players: all in one go. */
export function NewGameForm({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const arenas = useQuery({ queryKey: ['arenas'], queryFn: () => api<ArenaSummary[]>('/arenas') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserAccount[]>('/users') });
  const [name, setName] = useState('');
  const [arenaId, setArenaId] = useState('');
  const [testMode, setTestMode] = useState(false);
  const [players, setPlayers] = useState<UserAccount[]>([]);
  const create = useMutation({
    mutationFn: () =>
      api<{ id: number }>('/games', {
        method: 'POST',
        body: { name, arenaId: Number(arenaId), testMode, userIds: players.map((p) => p.id) },
      }),
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: ['games'] });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void navigate(`/gm/games/${id}`);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };
  const error =
    create.error instanceof ApiError
      ? (create.error.code && errorText[create.error.code]) || 'Creating the game failed.'
      : create.error
        ? 'Creating the game failed.'
        : null;

  return (
    <form className="card form new-game" onSubmit={submit}>
      <h2>New game</h2>
      <label className="stack">
        Name
        <input
          placeholder="e.g. The 1st Thirsty Games"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          required
          autoFocus
        />
      </label>
      <label className="stack">
        Arena
        <select value={arenaId} onChange={(e) => setArenaId(e.target.value)} required>
          <option value="">Choose arena…</option>
          {arenas.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.hotspotCount} places)
            </option>
          ))}
        </select>
      </label>
      {arenas.data?.length === 0 && (
        <p className="muted small">
          No arenas yet. <Link to="/gm/arenas/new">Design one first.</Link>
        </p>
      )}
      <div className="stack">
        <span>Players ({players.length})</span>
        <PlayerSearch
          users={users.data ?? []}
          chosen={players.map((p) => p.id)}
          onAdd={(u) => setPlayers([...players, u])}
        />
        {players.length > 0 ? (
          <ol className="chosen-players">
            {players.map((p) => (
              <li key={p.id}>
                <span>
                  {p.displayName} <span className="muted small">@{p.username}</span>
                </span>
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Remove ${p.displayName}`}
                  onClick={() => setPlayers(players.filter((x) => x.id !== p.id))}
                >
                  ✕
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted small">
            No players yet. You can also add them later on the game page.
          </p>
        )}
      </div>
      <label className="row small" title="Players can set their location by clicking the map">
        <input type="checkbox" checked={testMode} onChange={(e) => setTestMode(e.target.checked)} />
        🧪 Testing mode
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" disabled={create.isPending}>
          Create game
          {players.length > 0 && ` with ${players.length} player${players.length === 1 ? '' : 's'}`}
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
