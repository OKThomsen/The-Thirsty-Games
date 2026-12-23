import { AIRSTRIKE_DAMAGE, AIRSTRIKE_DELAY_MIN } from '@thirsty/core';
import { useState } from 'react';
import { clock, useNow } from '../../components/GameMap';
import type { GameState } from '../../types';
import type { GameAction } from './GameTools';

const placeName = (state: GameState, id: number) =>
  state.hotspots.find((h) => h.id === id)?.name ?? '?';
const tributeName = (state: GameState, id: number | null) =>
  state.tributes.find((t) => t.id === id)?.name ?? '?';

/** Delay, damage and whether players hear about it: the settings of an airstrike. */
function StrikeSettings({
  value,
  onChange,
}: {
  value: { delayMin: number; damage: number; announce: boolean };
  onChange: (next: { delayMin: number; damage: number; announce: boolean }) => void;
}) {
  return (
    <div className="row">
      <label>
        Lands in (min)
        <input
          type="number"
          min={0}
          max={120}
          value={value.delayMin}
          onChange={(e) => onChange({ ...value, delayMin: Number(e.target.value) })}
        />
      </label>
      <label>
        Damage
        <input
          type="number"
          min={0}
          max={100}
          value={value.damage}
          onChange={(e) => onChange({ ...value, damage: Number(e.target.value) })}
        />
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={value.announce}
          onChange={(e) => onChange({ ...value, announce: e.target.checked })}
        />
        Warn the players
      </label>
    </div>
  );
}

const defaults = { delayMin: AIRSTRIKE_DELAY_MIN, damage: AIRSTRIKE_DAMAGE, announce: true };

/** A tribute radioed in an airstrike: confirm it (it's on its way) or turn it down. */
export function RadioCalls({ state, act }: { state: GameState; act: GameAction }) {
  const [settings, setSettings] = useState(defaults);
  const [open, setOpen] = useState<number | null>(null);
  const calls = state.airstrikes.filter((s) => s.status === 'requested');
  return calls.map((s) => (
    <div key={s.id} className="card radio-call">
      <span>
        📻 <strong>{tributeName(state, s.requestedBy)}</strong> calls in an airstrike on{' '}
        <strong>{placeName(state, s.hotspotId)}</strong>
      </span>
      {open === s.id && <StrikeSettings value={settings} onChange={setSettings} />}
      <span className="row">
        <button
          className="danger small"
          onClick={() => act({ path: '/airstrikes', body: { requestId: s.id, ...settings } })}
        >
          ✈ Confirm ({settings.delayMin} min, {settings.damage} HP)
        </button>
        {open !== s.id && (
          <button className="ghost small" onClick={() => setOpen(s.id)}>
            Settings…
          </button>
        )}
        <button className="ghost small" onClick={() => act({ path: `/airstrikes/${s.id}/deny` })}>
          Deny
        </button>
      </span>
    </div>
  ));
}

/** Order an airstrike on a place, and see (and call off) those on their way. */
export function AirstrikeTool({ state, act }: { state: GameState; act: GameAction }) {
  const [hotspotId, setHotspotId] = useState<number | null>(null);
  const [settings, setSettings] = useState(defaults);
  const coming = state.airstrikes.filter((s) => s.status === 'scheduled');
  const now = useNow(coming.length > 0);
  return (
    <details className="tool" open={coming.length > 0 || undefined}>
      <summary>✈ Airstrike{coming.length > 0 ? ` (${coming.length} on the way)` : ''}</summary>
      <p className="muted small">
        Flattens a place: everyone standing there loses the damage, its items, mines and spycams are
        gone. Warned players see the target and a countdown.
      </p>
      <div className="row">
        <select
          value={hotspotId ?? ''}
          onChange={(e) => setHotspotId(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">Choose a place…</option>
          {state.hotspots
            .filter((h) => !h.ruined && h.kind !== 'airdrop')
            .map((h) => (
              <option key={h.id} value={h.id}>
                {h.kind === 'poi' ? '📸' : '🍺'} {h.name}
              </option>
            ))}
        </select>
      </div>
      <StrikeSettings value={settings} onChange={setSettings} />
      <button
        className="danger"
        disabled={hotspotId === null}
        onClick={() =>
          act(
            { path: '/airstrikes', body: { hotspotId, ...settings } },
            { onSuccess: () => setHotspotId(null) },
          )
        }
      >
        ✈ Launch airstrike
      </button>
      {coming.length > 0 && (
        <ul className="list">
          {coming.map((s) => (
            <li key={s.id}>
              ✈ {placeName(state, s.hotspotId)} in{' '}
              <strong>{s.landsAt ? clock(Date.parse(s.landsAt) - now) : '?'}</strong>
              <span className="muted small">
                {s.damage} HP{s.announced ? '' : ' · secret'}
                {s.requestedBy !== null && ` · radioed by ${tributeName(state, s.requestedBy)}`}
              </span>
              <button
                className="ghost small"
                onClick={() => act({ path: `/airstrikes/${s.id}/cancel` })}
              >
                Call off
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
