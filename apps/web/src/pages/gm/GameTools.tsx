import {
  AIRDROP_DELAY_MIN,
  AIRDROP_ITEMS,
  AIRDROP_RADIUS_M,
  DEFAULT_WEAPON,
  districtNames,
  HAZARD_DAMAGE,
  HAZARD_DELAY_MIN,
  HAZARD_INTERVAL_S,
  intervalText,
  MAX_AIRDROP_DELAY_MIN,
  MAX_AIRDROP_ITEMS,
  MAX_HAZARD_DELAY_MIN,
  MAX_HAZARD_DURATION_MIN,
  ITEMS,
  type LatLng,
  type Circle as ZoneCircle,
  type LootChances,
} from '@thirsty/core';
import { useState } from 'react';
import { clock, useNow } from '../../components/GameMap';
import { SearchList } from '../../components/SearchList';
import { LootChancesPanel } from '../../components/LootChancesPanel';
import type { GameState } from '../../types';

/** Runs a gamemaster action on this game (POST unless a method is given). */
export type GameAction = (
  request: { path: string; method?: string; body?: unknown },
  options?: { onSuccess?: () => void },
) => void;

export interface AirdropDraft {
  /** Null until the map is clicked. */
  position: LatLng | null;
  count: number;
  delayMin: number;
}

/** An airdrop on any spot of the map: everyone sees where and when it lands. */
export function AirdropTool({
  state,
  act,
  draft,
  setDraft,
}: {
  state: GameState;
  act: GameAction;
  draft: AirdropDraft | null;
  setDraft: (draft: AirdropDraft | null) => void;
}) {
  const drops = state.hotspots.filter((h) => h.kind === 'airdrop');
  const now = useNow(drops.some((h) => !h.landed));
  const inRange = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;
  const ok =
    draft !== null &&
    draft.position !== null &&
    inRange(draft.count, MAX_AIRDROP_ITEMS) &&
    inRange(draft.delayMin, MAX_AIRDROP_DELAY_MIN);
  return (
    <details className="tool">
      <summary>📦 Airdrop ({drops.length})</summary>
      <ul className="check-list">
        {drops.map((h) => (
          <li key={h.id} className="row spread">
            <span>
              {h.landed ? 'Landed' : `Lands in ${clock(Date.parse(h.landsAt!) - now)}`}{' '}
              <span className="muted small">
                · {h.stock.length} item{h.stock.length === 1 ? '' : 's'}
              </span>
            </span>
            <button
              className="ghost small"
              onClick={() => act({ path: `/hotspots/${h.id}`, method: 'DELETE' })}
            >
              {h.landed ? 'Remove' : 'Call off'}
            </button>
          </li>
        ))}
      </ul>
      {draft === null ? (
        <button
          onClick={() =>
            setDraft({ position: null, count: AIRDROP_ITEMS, delayMin: AIRDROP_DELAY_MIN })
          }
        >
          Send an airdrop…
        </button>
      ) : (
        <div className="stack">
          <p className="muted small">
            {draft.position
              ? 'Click the map again to move it.'
              : 'Click the map where it should land.'}{' '}
            Everyone sees the spot and a countdown. A photo within {AIRDROP_RADIUS_M} m opens it;
            once empty it disappears after 2 minutes.
          </p>
          <div className="row">
            <label>
              Lands in (min)
              <input
                type="number"
                min={1}
                max={MAX_AIRDROP_DELAY_MIN}
                value={draft.delayMin}
                onChange={(e) => setDraft({ ...draft, delayMin: Number(e.target.value) })}
              />
            </label>
            <label>
              Random items
              <input
                type="number"
                min={1}
                max={MAX_AIRDROP_ITEMS}
                value={draft.count}
                onChange={(e) => setDraft({ ...draft, count: Number(e.target.value) })}
              />
            </label>
          </div>
          <div className="row">
            <button
              className="primary"
              disabled={!ok}
              onClick={() =>
                act({ path: '/airdrops', body: draft }, { onSuccess: () => setDraft(null) })
              }
            >
              Send it
            </button>
            <button onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}
    </details>
  );
}

/** Restock bars: random items added at each. Everyone hears where. */
export function RestockTool({ state, act }: { state: GameState; act: GameAction }) {
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [count, setCount] = useState(3);
  const places = state.hotspots.filter((h) => h.kind !== 'airdrop');
  const toggle = (id: number) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };
  const drop = (hotspotIds: number[]) =>
    act(
      { path: '/restock', body: { hotspotIds, count } },
      { onSuccess: () => setChosen(new Set()) },
    );
  return (
    <details className="tool">
      <summary>🔄 Restock bars</summary>
      <p className="muted small">Adds random items at the bars. Everyone hears where.</p>
      <ul className="check-list">
        {places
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
          Restock {chosen.size} bar{chosen.size === 1 ? '' : 's'}
        </button>
        <button onClick={() => drop(places.map((h) => h.id))} disabled={places.length === 0}>
          All bars
        </button>
      </div>
    </details>
  );
}

const GIFTS = ITEMS.filter((i) => i.key !== DEFAULT_WEAPON);

/** A sponsor's gift to one tribute. Only they hear of it. */
export function SponsorTool({ state, act }: { state: GameState; act: GameAction }) {
  const [tributeId, setTributeId] = useState<number | null>(null);
  const [itemKey, setItemKey] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const alive = state.tributes.filter((t) => t.alive);
  const tribute = alive.find((t) => t.id === tributeId);
  const item = GIFTS.find((i) => i.key === itemKey);
  return (
    <details className="tool">
      <summary>🪂 Sponsor a tribute</summary>
      <div className="stack">
        <SearchList
          label="Search tributes"
          options={alive.map((t) => ({ value: t.id, name: t.name }))}
          value={tributeId}
          onChange={setTributeId}
        />
        <SearchList
          label="Search items"
          options={GIFTS.map((i) => ({ value: i.key, name: i.name, icon: i.icon }))}
          value={itemKey}
          onChange={setItemKey}
        />
        <input
          placeholder="Note from the sponsor (optional)"
          maxLength={200}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button
          className="primary"
          disabled={!tribute || !item}
          onClick={() =>
            tribute &&
            item &&
            act(
              {
                path: '/sponsor',
                body: {
                  tributeId: tribute.id,
                  item: item.key,
                  ...(message.trim() ? { message } : {}),
                },
              },
              { onSuccess: () => setMessage('') },
            )
          }
        >
          {tribute && item ? `Send ${item.icon} ${item.name} to ${tribute.name}` : 'Send gift'}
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
  /** Whether it goes in the circle or fills the district. */
  target: 'circle' | 'district';
  area: ZoneCircle;
  /** Null until one is picked. */
  district: string | null;
  damage: number;
  intervalS: number;
  /** Minutes of warning before it takes effect. */
  delayMin: number;
  /** Minutes it lasts once in effect; null: until cleared. */
  durationMin: number | null;
}

/** Place a hazard by clicking the map: around a spot or a bar, or over a whole district. */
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
  const districts = districtNames(state.startZone, state.districts);
  const start = () =>
    setDraft({
      name: HAZARD_PRESETS[0]!,
      target: 'circle',
      district: null,
      area: { center: state.zone.center, radiusM: 80 },
      damage: HAZARD_DAMAGE,
      intervalS: HAZARD_INTERVAL_S,
      delayMin: HAZARD_DELAY_MIN,
      durationMin: null,
    });
  const stepOk =
    draft !== null &&
    draft.intervalS >= HAZARD_INTERVAL_S &&
    draft.intervalS % HAZARD_INTERVAL_S === 0;
  const delayOk =
    draft !== null &&
    Number.isInteger(draft.delayMin) &&
    draft.delayMin >= 0 &&
    draft.delayMin <= MAX_HAZARD_DELAY_MIN;
  const durationOk =
    draft !== null &&
    (draft.durationMin === null ||
      (Number.isInteger(draft.durationMin) &&
        draft.durationMin >= 1 &&
        draft.durationMin <= MAX_HAZARD_DURATION_MIN));
  const now = useNow(state.hazards.some((h) => !h.started || h.endsAt));
  return (
    <details className="tool">
      <summary>☣ Hazards ({state.hazards.length})</summary>
      <ul className="check-list">
        {state.hazards.map((h) => (
          <li key={h.id} className="row spread">
            <span>
              {h.name}{' '}
              <span className="muted small">
                · {h.damage} HP every {intervalText(h.intervalS)} ·{' '}
                {h.area ? `${Math.round(h.area.radiusM)} m` : `all of ${h.district}`}
                {!h.started && <strong> · starts in {clock(Date.parse(h.startsAt) - now)}</strong>}
                {h.endsAt &&
                  (h.started ? (
                    <strong> · clears in {clock(Date.parse(h.endsAt) - now)}</strong>
                  ) : (
                    `, lasts ${clock(Date.parse(h.endsAt) - Date.parse(h.startsAt))}`
                  ))}
              </span>
            </span>
            <button
              className="ghost small"
              onClick={() => act({ path: `/hazards/${h.id}`, method: 'DELETE' })}
            >
              {h.started ? 'Clear' : 'Call off'}
            </button>
          </li>
        ))}
      </ul>
      {draft === null ? (
        <button onClick={start}>Place a hazard…</button>
      ) : (
        <div className="stack">
          {districts.length > 0 && (
            <div className="row">
              <button
                className={`small ${draft.target === 'circle' ? 'primary' : ''}`}
                onClick={() => setDraft({ ...draft, target: 'circle' })}
              >
                ◯ Circle
              </button>
              <button
                className={`small ${draft.target === 'district' ? 'primary' : ''}`}
                onClick={() => setDraft({ ...draft, target: 'district' })}
              >
                🗺️ Whole district
              </button>
            </div>
          )}
          {draft.target === 'district' ? (
            <>
              <p className="muted small">Click a district on the map, or pick it here:</p>
              <select
                value={draft.district ?? ''}
                onChange={(e) => setDraft({ ...draft, district: e.target.value || null })}
              >
                <option value="">Which district…</option>
                {districts.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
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
            </>
          )}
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
          {draft.target === 'circle' && (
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
          )}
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
              Warning (min)
              <input
                type="number"
                min={0}
                max={MAX_HAZARD_DELAY_MIN}
                value={draft.delayMin}
                onChange={(e) => setDraft({ ...draft, delayMin: Number(e.target.value) })}
              />
            </label>
            <label>
              Lasts (min)
              <input
                type="number"
                min={1}
                max={MAX_HAZARD_DURATION_MIN}
                placeholder="∞"
                value={draft.durationMin ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    durationMin: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              />
            </label>
            <label>
              Every (seconds)
              <input
                type="number"
                min={HAZARD_INTERVAL_S}
                max={3600}
                step={HAZARD_INTERVAL_S}
                value={draft.intervalS}
                onChange={(e) => setDraft({ ...draft, intervalS: Number(e.target.value) })}
              />
            </label>
          </div>
          <p className="muted small">
            {draft.delayMin > 0
              ? 'Everyone sees where it comes and a countdown. It hurts from the moment the time is up.'
              : `It takes effect at once: tributes inside get ${draft.intervalS} seconds to escape before the first hit.`}
            {draft.durationMin === null
              ? ' It stays until you clear it.'
              : durationOk &&
                ` It clears by itself after ${draft.durationMin} minute${draft.durationMin === 1 ? '' : 's'}.`}
            {!stepOk && ` The time must be in steps of ${HAZARD_INTERVAL_S} seconds.`}
          </p>
          <div className="row">
            <button
              className="primary"
              disabled={
                !draft.name.trim() ||
                !stepOk ||
                !delayOk ||
                !durationOk ||
                (draft.target === 'district' && draft.district === null)
              }
              onClick={() =>
                act(
                  {
                    path: '/hazards',
                    body: {
                      name: draft.name,
                      damage: draft.damage,
                      intervalS: draft.intervalS,
                      delayMin: draft.delayMin,
                      ...(draft.durationMin !== null ? { durationMin: draft.durationMin } : {}),
                      ...(draft.target === 'district'
                        ? { district: draft.district }
                        : { area: { ...draft.area, radiusM: Math.round(draft.area.radiusM) } }),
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
