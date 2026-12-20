import {
  BACKPACK_SLOTS,
  DEFAULT_WEAPON,
  inSlot,
  ITEMS,
  MAX_WEAPONS,
  RANDOM_ITEM,
} from '@thirsty/core';
import { useState } from 'react';
import { ItemTile } from '../../components/Inventory';
import { itemIcon, itemName } from '../../format';
import type { GameState } from '../../types';
import type { GameAction } from './GameTools';

type Tribute = GameState['tributes'][number];

const GIFTS = ITEMS.filter((i) => i.key !== DEFAULT_WEAPON);

/**
 * A list of items with ✕ on each, plus "add any item". No limits: the gamemaster's call.
 * `allowRandom` also offers "🎲 Random" (arena presets, rolled when a game starts).
 */
export function ItemListEditor({
  items,
  onChange,
  allowRandom = false,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  allowRandom?: boolean;
}) {
  const [add, setAdd] = useState(allowRandom ? RANDOM_ITEM : GIFTS[0]!.key);
  return (
    <div className="stack">
      <div className="tiles">
        {items.map((key, i) => (
          <div key={`${key}-${i}`} className="tile-wrap">
            <ItemTile itemKey={key} />
            <button
              className="tile-remove"
              title={`Remove ${itemName(key)}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          </div>
        ))}
        {items.length === 0 && <p className="muted small">Nothing.</p>}
      </div>
      <div className="row">
        <select value={add} onChange={(e) => setAdd(e.target.value)}>
          {allowRandom && <option value={RANDOM_ITEM}>🎲 Random item</option>}
          {GIFTS.map((i) => (
            <option key={i.key} value={i.key}>
              {i.icon} {i.name}
            </option>
          ))}
        </select>
        <button onClick={() => onChange([...items, add])}>Add</button>
      </div>
    </div>
  );
}

/**
 * Full control over one tribute: HP (also to revive or kill), max HP, inventory without slot
 * limits, and an unclaimed gift. Nothing is saved until "Save".
 */
export function TributeEditor({
  tribute,
  act,
  onClose,
}: {
  tribute: Tribute;
  act: GameAction;
  onClose: () => void;
}) {
  const [hp, setHp] = useState(tribute.alive ? tribute.hp : tribute.maxHp);
  const [maxHp, setMaxHp] = useState(tribute.maxHp);
  const [items, setItems] = useState(tribute.items);
  const weapons = inSlot(items, 'hands').length;
  const supplies = inSlot(items, 'backpack').length;
  const save = (body: Record<string, unknown>) =>
    act({ path: `/tributes/${tribute.id}`, method: 'PATCH', body }, { onSuccess: onClose });
  const changes = () => ({
    ...(hp !== tribute.hp ? { hp } : {}),
    ...(maxHp !== tribute.maxHp ? { maxHp } : {}),
    ...(JSON.stringify(items) !== JSON.stringify(tribute.items) ? { items } : {}),
  });

  return (
    <div className="editor-panel stack">
      {!tribute.alive && (
        <div className="row">
          <button className="primary" disabled={hp < 1} onClick={() => save({ hp, maxHp, items })}>
            💚 Revive with {hp} HP
          </button>
          <span className="muted small">
            {tribute.deathAnnounced
              ? 'Their death was announced: players are told they are back.'
              : 'Players never heard of the death.'}
          </span>
        </div>
      )}
      <div className="row">
        <label>
          HP
          <input
            type="number"
            min={0}
            max={999}
            value={hp}
            onChange={(e) => setHp(Math.max(0, Number(e.target.value)))}
          />
        </label>
        <label>
          Max HP
          <input
            type="number"
            min={1}
            max={999}
            value={maxHp}
            onChange={(e) => setMaxHp(Math.max(1, Number(e.target.value)))}
          />
        </label>
        <span className="row">
          <button className="small" onClick={() => setHp(Math.max(0, hp - 1))}>
            −1
          </button>
          <button className="small" onClick={() => setHp(hp + 1)}>
            +1
          </button>
          <button className="small" onClick={() => setHp(maxHp)}>
            Full
          </button>
        </span>
      </div>
      {tribute.alive && hp === 0 && (
        <p className="error small">HP 0 kills them (not announced until you do).</p>
      )}
      <div>
        <strong className="small">
          Inventory · {weapons} weapon{weapons === 1 ? '' : 's'} (players can carry {MAX_WEAPONS}) ·{' '}
          {supplies} supplies ({BACKPACK_SLOTS})
        </strong>
        <ItemListEditor items={items} onChange={setItems} />
      </div>
      {tribute.pendingItem && (
        <div className="row">
          <span className="small">
            Unclaimed gift: {itemIcon(tribute.pendingItem)} {itemName(tribute.pendingItem)}
          </span>
          <button className="small" onClick={() => save({ clearPending: true })}>
            Clear it
          </button>
        </div>
      )}
      <div className="row">
        {tribute.alive && (
          <button
            className="primary"
            disabled={Object.keys(changes()).length === 0}
            onClick={() => save(changes())}
          >
            Save
          </button>
        )}
        <button onClick={onClose}>Cancel</button>
      </div>
      <p className="muted small">The player gets a private note about what you changed.</p>
    </div>
  );
}

/** Full control over what lies at each bar. */
export function BarStockTool({ state, act }: { state: GameState; act: GameAction }) {
  const [barId, setBarId] = useState<number | null>(null);
  const bar = state.hotspots.find((h) => h.id === barId);
  return (
    <details className="tool">
      <summary>🍺 Bar stock</summary>
      <select
        value={barId ?? ''}
        onChange={(e) => setBarId(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Choose a bar…</option>
        {state.hotspots.map((h) => (
          <option key={h.id} value={h.id}>
            {h.kind === 'poi' ? '📸' : '🍺'} {h.name} ({h.stock.length} items)
          </option>
        ))}
      </select>
      {bar && (
        <ItemListEditor
          items={bar.stock}
          onChange={(stock) =>
            act({ path: `/hotspots/${bar.id}/stock`, method: 'PUT', body: { stock } })
          }
        />
      )}
      <p className="muted small">Changes are saved at once. Players are not told.</p>
    </details>
  );
}
