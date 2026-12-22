import { DEFAULT_WEAPON, ITEMS, type Circle as ZoneCircle, type LootChances } from '@thirsty/core';
import { useState } from 'react';
import { LootChancesPanel } from '../../components/LootChancesPanel';
import type { GameState } from '../../types';

/** Runs a gamemaster action on this game (POST unless a method is given). */
export type GameAction = (
  request: { path: string; method?: string; body?: unknown },
  options?: { onSuccess?: () => void },
) => void;

/** Restock bars: random items dropped at each. Everyone hears where. */
export function AirdropTool({ state, act }: { state: GameState; act: GameAction }) {
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [count, setCount] = useState(3);
  const toggle = (id: number) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };
  const drop = (hotspotIds: number[]) =>
    act(
      { path: '/airdrop', body: { hotspotIds, count } },
      { onSuccess: () => setChosen(new Set()) },
    );
  return (
    <details className="tool">
      <summary>📦 Airdrop</summary>
      <p className="muted small">Drops random items at the bars. Everyone hears where.</p>
      <ul className="check-list">
        {state.hotspots
          .filter((h) => !h.ruined)
          .map((h) => (
            <li key={h.id}>
              <label>
                <input type="checkbox" checked={chosen.has(h.id)} onChange={() => toggle(h.id)} />
                {h.name} <span className="muted small">({h.stock.length} items)</span>
              </label>
            </li>
          ))}
      </ul>
      <label>
        Items per bar
        <input
          type="number"
          min={1}
          max={20}
          value={count}
          onChange={(e) => setCount(Number(e.target.value))}
        />
      </label>
      <div className="row">
        <button className="primary" disabled={chosen.size === 0} onClick={() => drop([...chosen])}>
          Airdrop to {chosen.size} bar{chosen.size === 1 ? '' : 's'}
        </button>
        <button
          onClick={() => drop(state.hotspots.map((h) => h.id))}
          disabled={state.hotspots.length === 0}
        >
          All bars
        </button>
      </div>
    </details>
  );
}

const GIFTS = ITEMS.filter((i) => i.key !== DEFAULT_WEAPON);

/** A sponsor's gift to one tribute. Only they hear of it. */
export function SponsorTool({ state, act }: { state: GameState; act: GameAction }) {
  const [tributeId, setTributeId] = useState('');
  const [item, setItem] = useState(GIFTS[0]!.key);
  const [message, setMessage] = useState('');
  const alive = state.tributes.filter((t) => t.alive);
  return (
    <details className="tool">
      <summary>🪂 Sponsor a tribute</summary>
      <div className="stack">
        <select value={tributeId} onChange={(e) => setTributeId(e.target.value)}>
          <option value="">Choose a tribute…</option>
          {alive.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select value={item} onChange={(e) => setItem(e.target.value)}>
          {GIFTS.map((i) => (
            <option key={i.key} value={i.key}>
              {i.name} ({i.kind === 'weapon' ? `${i.damage} dmg` : i.description})
            </option>
          ))}
        </select>
        <input
          placeholder="Note from the sponsor (optional)"
          maxLength={200}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button
          className="primary"
          disabled={!tributeId}
          onClick={() =>
            act(
              {
                path: '/sponsor',
                body: {
                  tributeId: Number(tributeId),
                  item,
                  ...(message.trim() ? { message } : {}),
                },
              },
              { onSuccess: () => setMessage('') },
            )
          }
        >
          Send gift
        </button>
      </div>
    </details>
  );
}

const HAZARD_PRESETS = [
  'Poison fog',
  'Tracker jackers',
  'Firestorm',
  'Mutts',
  'Acid rain',
  'Blood rain',
];

export interface HazardDraft {
  name: string;
  area: ZoneCircle;
  damage: number;
  intervalMin: number;
}

/** Place a hazard by clicking the map (or around a bar), and clear existing ones. */
export function HazardTool({
  state,
  act,
  draft,
  setDraft,
}: {
  state: GameState;
  act: GameAction;
  draft: HazardDraft | null;
  setDraft: (draft: HazardDraft | null) => void;
}) {
  const start = () =>
    setDraft({
      name: HAZARD_PRESETS[0]!,
      area: { center: state.zone.center, radiusM: 80 },
      damage: 1,
      intervalMin: 5,
    });
  return (
    <details className="tool">
      <summary>☣ Hazards ({state.hazards.length})</summary>
      <ul className="check-list">
        {state.hazards.map((h) => (
          <li key={h.id} className="row spread">
            <span>
              {h.name}{' '}
              <span className="muted small">
                · {h.damage} HP / {h.intervalMin} min · {Math.round(h.area.radiusM)} m
              </span>
            </span>
            <button
              className="ghost small"
              onClick={() => act({ path: `/hazards/${h.id}`, method: 'DELETE' })}
            >
              Clear
            </button>
          </li>
        ))}
      </ul>
      {draft === null ? (
        <button onClick={start}>Place a hazard…</button>
      ) : (
        <div className="stack">
          <p className="muted small">Click the map to place it, or put it on a bar:</p>
          <select
            value=""
            onChange={(e) => {
              const bar = state.hotspots.find((h) => h.id === Number(e.target.value));
              if (bar)
                setDraft({
                  ...draft,
                  area: {
                    center: { lat: bar.lat, lng: bar.lng },
                    radiusM: Math.max(draft.area.radiusM, bar.radiusM * 1.5),
                  },
                });
            }}
          >
            <option value="">Put it on a bar…</option>
            {state.hotspots.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
          <input
            list="hazard-presets"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <datalist id="hazard-presets">
            {HAZARD_PRESETS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <label>
            Radius: {Math.round(draft.area.radiusM)} m
            <input
              type="range"
              min={20}
              max={600}
              step={10}
              value={draft.area.radiusM}
              onChange={(e) =>
                setDraft({ ...draft, area: { ...draft.area, radiusM: Number(e.target.value) } })
              }
            />
          </label>
          <div className="row">
            <label>
              Damage
              <input
                type="number"
                min={1}
                max={10}
                value={draft.damage}
                onChange={(e) => setDraft({ ...draft, damage: Number(e.target.value) })}
              />
            </label>
            <label>
              Every (min)
              <input
                type="number"
                min={1}
                max={60}
                value={draft.intervalMin}
                onChange={(e) => setDraft({ ...draft, intervalMin: Number(e.target.value) })}
              />
            </label>
          </div>
          <p className="muted small">
            Tributes inside get {draft.intervalMin} min to escape before the first hit.
          </p>
          <div className="row">
            <button
              className="primary"
              disabled={!draft.name.trim()}
              onClick={() =>
                act(
                  {
                    path: '/hazards',
                    body: {
                      ...draft,
                      area: { ...draft.area, radiusM: Math.round(draft.area.radiusM) },
                    },
                  },
                  { onSuccess: () => setDraft(null) },
                )
              }
            >
              Unleash it
            </button>
            <button onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}
    </details>
  );
}

/**
 * The item chances for random loot in this game, for bars and points of interest. Changes count
 * from the moment they're saved: new places and airdrops roll with them.
 */
export function LootTool({ state, act }: { state: GameState; act: GameAction }) {
  const [draft, setDraft] = useState<LootChances | null>(null);
  return (
    <details className="tool">
      <summary>🎲 Item chances</summary>
      <p className="muted small">
        How likely each item is in random loot from now on: new places and airdrops. Items already
        lying at places stay.
      </p>
      <LootChancesPanel value={draft ?? state.loot} onChange={setDraft} />
      <div className="row">
        <button
          className="primary"
          disabled={draft === null}
          onClick={() =>
            act(
              { path: '/loot', method: 'PUT', body: { loot: draft } },
              { onSuccess: () => setDraft(null) },
            )
          }
        >
          Save chances
        </button>
        {draft !== null && (
          <button className="ghost" onClick={() => setDraft(null)}>
            Undo changes
          </button>
        )}
      </div>
    </details>
  );
}

/**
 * The game's districts come from its arena when the game is made; districts drawn in the arena
 * afterwards are brought in here.
 */
export function DistrictsTool({ state, act }: { state: GameState; act: GameAction }) {
  const [done, setDone] = useState(false);
  const names = state.districts?.names.length ?? 0;
  return (
    <details className="tool">
      <summary>🗺️ Districts</summary>
      <p className="muted small">
        {names === 0 ? 'This game has no districts.' : `This game has ${names} named districts.`} A
        game copies its arena's districts when it is made; changes in the arena editor after that
        only reach the game from here. Photos already taken keep their district.
      </p>
      <button
        onClick={() =>
          act({ path: '/districts/from-arena', method: 'POST' }, { onSuccess: () => setDone(true) })
        }
      >
        Copy districts from the arena
      </button>
      {done && <p className="small">Copied – players and /live see them now.</p>}
    </details>
  );
}
