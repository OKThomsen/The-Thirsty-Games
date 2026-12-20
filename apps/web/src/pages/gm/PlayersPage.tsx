import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api';
import type { UserAccount } from '../../types';

/** Player accounts: approve sign-ups, remove accounts. */
export function PlayersPage() {
  const queryClient = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserAccount[]>('/users') });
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
          <li key={u.id}>
            <strong>{u.displayName}</strong> <span className="muted">@{u.username}</span>
            <button className="primary" onClick={() => approve.mutate(u.id)}>
              Approve
            </button>
            <button className="danger" onClick={() => remove.mutate(u.id)}>
              Reject
            </button>
          </li>
        ))}
        {pending.length === 0 && <li className="muted">Nobody waiting.</li>}
      </ul>
      <h2>Approved</h2>
      <ul className="list">
        {active.map((u) => (
          <li key={u.id}>
            <strong>{u.displayName}</strong> <span className="muted">@{u.username}</span>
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
          </li>
        ))}
        {active.length === 0 && <li className="muted">No approved players yet.</li>}
      </ul>
    </main>
  );
}
