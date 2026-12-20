import { useState } from 'react';
import type { GameState } from '../../types';
import type { GameAction } from './GameTools';
import { ItemListEditor } from './TributeEditor';

export type Adding = 'bar' | 'poi' | null;

/**
 * Bars and points of interest during a game: add them on the map, edit, stock, blow up or delete.
 * Full control: works in any game state (blowing up only while running).
 */
export function PlacesTool({
  state,
  act,
  selected,
  setSelected,
  adding,
  setAdding,
}: {
  state: GameState;
  act: GameAction;
  selected: number | null;
  setSelected: (id: number | null) => void;
  adding: Adding;
  setAdding: (adding: Adding) => void;
}) {
  const place = state.hotspots.find((h) => h.id === selected);
  const [damage, setDamage] = useState(3);
  const [confirm, setConfirm] = useState<'explode' | 'delete' | null>(null);
  const photos = place ? state.photos.filter((p) => p.hotspotId === place.id).length : 0;
  const path = place ? `/hotspots/${place.id}` : '';
  const patch = (body: object) => act({ path, method: 'PATCH', body });
  const choose = (id: number | null) => {
    setSelected(id);
    setConfirm(null);
  };

  return (
    <details className="tool" open={selected !== null || adding !== null || undefined}>
      <summary>🍺 Bars and points of interest</summary>
      <div className="row">
        {(['bar', 'poi'] as const).map((kind) => (
          <button
            key={kind}
            className={adding === kind ? 'primary small' : 'small'}
            onClick={() => setAdding(adding === kind ? null : kind)}
          >
            {kind === 'bar' ? '🍺 Add bar' : '📸 Add point of interest'}
          </button>
        ))}
      </div>
      {adding && (
        <p className="muted small">
          Click the map to place it (3 random items). Click the button again to stop.
        </p>
      )}
      <select
        value={selected ?? ''}
        onChange={(e) => choose(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Choose a place (or click it on the map)…</option>
        {state.hotspots.map((h) => (
          <option key={h.id} value={h.id}>
            {h.ruined ? '🏚️' : h.kind === 'poi' ? '📸' : '🍺'} {h.name} ({h.stock.length} items)
          </option>
        ))}
      </select>
      {place && (
        <div className="stack" key={place.id}>
          <label className="stack small">
            Name
            <input
              defaultValue={place.name}
              maxLength={60}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== place.name) patch({ name });
              }}
            />
          </label>
          {place.kind === 'poi' && (
            <label className="stack small">
              📸 Photo task
              <input
                defaultValue={place.task ?? ''}
                maxLength={200}
                onBlur={(e) => {
                  if (e.target.value !== (place.task ?? '')) patch({ task: e.target.value });
                }}
              />
            </label>
          )}
          <label className="stack small">
            Check-in radius (m)
            <input
              type="number"
              min={5}
              max={500}
              defaultValue={place.radiusM}
              onBlur={(e) => {
                const radiusM = Number(e.target.value);
                if (radiusM >= 5 && radiusM <= 500 && radiusM !== place.radiusM) patch({ radiusM });
              }}
            />
          </label>
          {!place.ruined && (
            <>
              <span className="small">Items (saved at once, players are not told):</span>
              <ItemListEditor
                items={place.stock}
                onChange={(stock) => act({ path: `${path}/stock`, method: 'PUT', body: { stock } })}
              />
            </>
          )}
          {state.status === 'running' && !place.ruined && (
            <div className="row">
              <label className="small">
                💥 Damage{' '}
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={damage}
                  style={{ width: '4rem' }}
                  onChange={(e) => setDamage(Math.max(0, Math.round(Number(e.target.value))))}
                />
              </label>
              {confirm === 'explode' ? (
                <>
                  <button
                    className="danger small"
                    onClick={() =>
                      act(
                        { path: `${path}/explode`, body: { damage } },
                        { onSuccess: () => setConfirm(null) },
                      )
                    }
                  >
                    Blow it up
                  </button>
                  <button className="small" onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button className="small" onClick={() => setConfirm('explode')}>
                  💥 Explode
                </button>
              )}
            </div>
          )}
          {confirm === 'explode' && (
            <p className="small">
              Everyone standing at {place.name} loses {damage} HP, its items are destroyed and it
              becomes a ruin. Everyone hears about it.
            </p>
          )}
          <div className="row">
            {confirm === 'delete' ? (
              <>
                <button
                  className="danger small"
                  onClick={() => act({ path, method: 'DELETE' }, { onSuccess: () => choose(null) })}
                >
                  Delete {place.name}
                  {photos > 0 && ` and its ${photos} photo${photos === 1 ? '' : 's'}`}
                </button>
                <button className="small" onClick={() => setConfirm(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <button className="small" onClick={() => setConfirm('delete')}>
                🗑️ Delete
              </button>
            )}
          </div>
        </div>
      )}
    </details>
  );
}
