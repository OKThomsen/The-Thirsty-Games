import {
  BACKPACK_SLOTS,
  inSlot,
  itemByKey,
  MAX_WEAPONS,
  TRACKER,
  RADIO,
  MINE,
  SPYCAM,
  SCANNER,
  type Slot,
} from '@thirsty/core';
import { useState } from 'react';
import { describeItem, itemIcon, itemName } from '../format';

/** One item square: icon and name, or an empty slot. */
export function ItemTile({
  itemKey,
  selected = false,
  onClick,
  badge,
}: {
  itemKey: string | null;
  selected?: boolean;
  onClick?: () => void;
  badge?: string;
}) {
  if (itemKey === null) return <div className="tile empty" aria-label="Empty slot" />;
  return (
    <button
      className={`tile ${selected ? 'selected' : ''}`}
      onClick={onClick}
      title={describeItem(itemKey)}
    >
      <span className="tile-icon">{itemIcon(itemKey)}</span>
      <span className="tile-name">{itemName(itemKey)}</span>
      {badge && <span className="tile-badge">{badge}</span>}
    </button>
  );
}

/** A row of slots, filled from the left, empty ones shown. */
function SlotRow({
  items,
  size,
  selected,
  onSelect,
}: {
  items: string[];
  size: number;
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="tiles">
      {/* A gamemaster can give more than fits: show every item, and the empty slots left. */}
      {Array.from({ length: Math.max(size, items.length) }, (_, i) => (
        <ItemTile
          key={i}
          itemKey={items[i] ?? null}
          selected={selected === i}
          onClick={() => onSelect(i)}
        />
      ))}
    </div>
  );
}

/**
 * The player's inventory: fists, two hands for weapons and a backpack for supplies. Tap an item
 * for its stats and what you can do with it.
 */
export function Inventory({
  items,
  alive,
  canUse,
  atBar,
  onUse,
  onDrop,
  onTrack,
  tracking = null,
  onRadio,
  onPlant,
  onScan,
}: {
  items: string[];
  alive: boolean;
  /** Healing items can be used (the game is running). */
  canUse: boolean;
  /** The bar the player is at: dropping leaves the item there. */
  atBar: string | null;
  onUse: (key: string) => void;
  onDrop: (key: string) => void;
  /** Using a tracker: opens the picker. */
  onTrack?: () => void;
  /** Who the tracker follows now (it can't pick someone else until they're announced fallen). */
  tracking?: string | null;
  /** Using a radio: opens the airstrike picker. */
  onRadio?: () => void;
  /** Plants a mine or spycam at the place the player stands at; left out when not at one. */
  onPlant?: (key: string) => void;
  /** Scans the place the player stands at for mines; left out when not at one. */
  onScan?: () => void;
}) {
  const [selected, setSelected] = useState<{ slot: Slot; index: number } | null>(null);
  const [confirmDrop, setConfirmDrop] = useState(false);
  const hands = inSlot(items, 'hands');
  const backpack = inSlot(items, 'backpack');
  const key = selected ? (selected.slot === 'hands' ? hands : backpack)[selected.index] : undefined;
  const item = key ? itemByKey(key) : undefined;
  const select = (slot: Slot, index: number) => {
    setConfirmDrop(false);
    const list = slot === 'hands' ? hands : backpack;
    setSelected(
      list[index] === undefined || (selected?.slot === slot && selected.index === index)
        ? null
        : { slot, index },
    );
  };
  const done = () => {
    setSelected(null);
    setConfirmDrop(false);
  };

  return (
    <div className="inventory">
      <div className="inv-section">
        <h3>
          Hands{' '}
          <span className="muted small">
            {hands.length}/{MAX_WEAPONS}
          </span>
        </h3>
        <div className="tiles">
          <ItemTile itemKey="fists" badge="always" onClick={() => setSelected(null)} />
        </div>
        <SlotRow
          items={hands}
          size={MAX_WEAPONS}
          selected={selected?.slot === 'hands' ? selected.index : null}
          onSelect={(i) => select('hands', i)}
        />
      </div>
      <div className="inv-section">
        <h3>
          Backpack{' '}
          <span className="muted small">
            {backpack.length}/{BACKPACK_SLOTS}
          </span>
        </h3>
        <SlotRow
          items={backpack}
          size={BACKPACK_SLOTS}
          selected={selected?.slot === 'backpack' ? selected.index : null}
          onSelect={(i) => select('backpack', i)}
        />
      </div>
      {key && item && (
        <div className="inv-detail">
          <div>
            <strong>
              {item.icon} {item.name}
            </strong>
            <div className="muted small">{describeItem(key)}</div>
          </div>
          {alive && (
            <div className="row">
              {canUse && item.kind === 'supply' && item.heal > 0 && (
                <button
                  className="primary small"
                  onClick={() => {
                    onUse(key);
                    done();
                  }}
                >
                  Use (+{item.heal} HP)
                </button>
              )}
              {canUse && key === TRACKER && onTrack && !tracking && (
                <button
                  className="primary small"
                  onClick={() => {
                    onTrack();
                    done();
                  }}
                >
                  📡 Use
                </button>
              )}
              {canUse && key === RADIO && onRadio && (
                <button
                  className="primary small"
                  onClick={() => {
                    onRadio();
                    done();
                  }}
                >
                  📻 Call an airstrike
                </button>
              )}
              {canUse &&
                (key === MINE || key === SPYCAM) &&
                (onPlant ? (
                  <button
                    className="primary small"
                    onClick={() => {
                      onPlant(key);
                      done();
                    }}
                  >
                    {item.icon} Plant at {atBar}
                  </button>
                ) : (
                  <span className="muted small">Stand at a bar to plant it.</span>
                ))}
              {canUse &&
                key === SCANNER &&
                (onScan ? (
                  <button
                    className="primary small"
                    onClick={() => {
                      onScan();
                      done();
                    }}
                  >
                    🔍 Scan {atBar}
                  </button>
                ) : (
                  <span className="muted small">Stand at a bar to scan it.</span>
                ))}
              {key === TRACKER && tracking && (
                <span className="muted small">Tracking {tracking}</span>
              )}
              {confirmDrop ? (
                <>
                  <button
                    className="danger small"
                    onClick={() => {
                      onDrop(key);
                      done();
                    }}
                  >
                    {atBar ? `Leave at ${atBar}` : 'Leave it here'}
                  </button>
                  <button className="small" onClick={() => setConfirmDrop(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button className="ghost small" onClick={() => setConfirmDrop(true)}>
                  Drop…
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
