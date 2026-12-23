import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api } from '../../api';
import { AvatarPicker } from '../../components/AvatarPicker';
import { timeAgo } from '../../format';
import type { UserAccount } from '../../types';

/** A player's picture and name, both changeable by the gamemaster, then the row's own buttons. */
function PlayerRow({
  user,
  onChanged,
  children,
}: {
  user: UserAccount;
  onChanged: () => unknown;
  children: ReactNode;
}) {
  const [name, setName] = useState<string | null>(null);
  const rename = useMutation({
    mutationFn: (displayName: string) =>
      api(`/users/${user.id}`, { method: 'PATCH', body: { displayName } }),
    onSuccess: async () => {
      await onChanged();
      setName(null);
    },
  });
  return (
    <li className="player-row">
      <AvatarPicker
        name={user.displayName}
        avatar={user.avatar}
        path={`/users/${user.id}/avatar`}
        size={44}
        onChanged={onChanged}
      />
      {name === null ? (
        <span className="player-name">
          <strong>{user.displayName}</strong> <span className="muted">@{user.username}</span>{' '}
          <button className="ghost small" onClick={() => setName(user.displayName)}>
            ✎ Rename
          </button>
        </span>
      ) : (
        <form
          className="row player-name"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) rename.mutate(name.trim());
          }}
        >
          <input
            value={name}
            maxLength={40}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            aria-label="Display name"
          />
          <button className="primary small" disabled={rename.isPending || !name.trim()}>
            Save
          </button>
          <button type="button" className="ghost small" onClick={() => setName(null)}>
            Cancel
          </button>
          {rename.isError && <span className="error small">Could not rename.</span>}
        </form>
      )}
      {user.inGame && <span className="tag">In {user.inGame}</span>}
      {children}
    </li>
  );
}

/** Whether a player's OwnTracks works, and a way to stop its key (a lost phone, say). */
function TrackingState({ user, onChanged }: { user: UserAccount; onChanged: () => unknown }) {
  const [asking, setAsking] = useState(false);
  const stop = useMutation({
    mutationFn: () => api(`/users/${user.id}/tracking`, { method: 'DELETE' }),
    onSuccess: async () => {
      await onChanged();
      setAsking(false);
    },
  });
  if (!user.hasTracking) return <span className="muted small">OwnTracks not set up</span>;
  if (asking)
    return (
      <>
        <span className="small">They must set it up again.</span>
        <button className="danger small" disabled={stop.isPending} onClick={() => stop.mutate()}>
          Reset
        </button>
        <button className="small" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </>
    );
  return (
    <span className="small">
      📡 {user.trackedAt ? timeAgo(user.trackedAt) : 'nothing yet'}{' '}
      <button className="ghost small" onClick={() => setAsking(true)}>
        Reset tracking
      </button>
    </span>
  );
}

/** Player accounts: approve sign-ups, rename players, set their pictures, remove accounts. */
export function PlayersPage() {
  const queryClient = useQueryClient();
  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api<UserAccount[]>('/users'),
    refetchInterval: 30_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] });
  const approve = useMutation({
    mutationFn: (id: number) => api(`/users/${id}/approve`, { method: 'POST' }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/users/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
  const [confirming, setConfirming] = useState<number | null>(null);

  const pending = users.data?.filter((u) => u.status === 'pending') ?? [];
  const active = users.data?.filter((u) => u.status === 'active') ?? [];
  return (
    <main className="page">
      <h1>Players</h1>
      <h2>Waiting for approval</h2>
      <ul className="list">
        {pending.map((u) => (
          <PlayerRow key={u.id} user={u} onChanged={refresh}>
            <button className="primary" onClick={() => approve.mutate(u.id)}>
              Approve
            </button>
            <button className="danger" onClick={() => remove.mutate(u.id)}>
              Reject
            </button>
          </PlayerRow>
        ))}
        {pending.length === 0 && <li className="muted">Nobody waiting.</li>}
      </ul>
      <h2>Approved</h2>
      <ul className="list">
        {active.map((u) => (
          <PlayerRow key={u.id} user={u} onChanged={refresh}>
            <TrackingState user={u} onChanged={refresh} />
            {confirming === u.id ? (
              <>
                <button className="danger" onClick={() => remove.mutate(u.id)}>
                  Delete for good
                </button>
                <button onClick={() => setConfirming(null)}>Cancel</button>
              </>
            ) : (
              <button className="ghost" onClick={() => setConfirming(u.id)}>
                Delete
              </button>
            )}
          </PlayerRow>
        ))}
        {active.length === 0 && <li className="muted">No approved players yet.</li>}
      </ul>
    </main>
  );
}
