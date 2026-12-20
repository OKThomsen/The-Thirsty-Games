import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../api';
import type { ArenaSummary } from '../../types';

export function ArenasPage() {
  const arenas = useQuery({ queryKey: ['arenas'], queryFn: () => api<ArenaSummary[]>('/arenas') });
  return (
    <main className="page">
      <div className="row spread">
        <h1>Arenas</h1>
        <Link className="button primary" to="/gm/arenas/new">
          New arena
        </Link>
      </div>
      <ul className="list">
        {arenas.data?.map((a) => (
          <li key={a.id}>
            <Link to={`/gm/arenas/${a.id}`}>{a.name}</Link>
            <span className="muted">{a.hotspotCount} bars</span>
            <span className="muted">edited {new Date(a.updatedAt).toLocaleDateString()}</span>
          </li>
        ))}
        {arenas.data?.length === 0 && <li className="muted">No arenas yet.</li>}
      </ul>
    </main>
  );
}
