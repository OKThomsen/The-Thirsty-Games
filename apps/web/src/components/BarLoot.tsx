import { hasRoomFor, inSlot, slotOf } from '@thirsty/core';
import { useState } from 'react';
import { describeItem, itemIcon, itemName } from '../format';
import type { GameHotspot } from '../types';
import { ItemTile } from './Inventory';

/**
 * Everything lying at the bar the player is at. Tap to take; with no room, pick what to leave
 * here in its place.
 */
export function BarLoot({
  bar,
  items,
  busy,
  onTake,
}: {
  bar: GameHotspot;
  items: string[];
  busy: boolean;
  onTake: (item: string, swap?: string) => void;
}) {
  const [choosing, setChoosing] = useState<string | null>(null);
  const swapOptions = choosing ? [...new Set(inSlot(items, slotOf(choosing)))] : [];
  return (
    <section className="card at-bar">
      <h3>🍺 You are at {bar.name}</h3>
      {bar.stock.length === 0 ? (
        <p className="muted small">Nothing left here. Wait for an airdrop.</p>
      ) : (
        <>
          <p className="muted small">
            {bar.stock.length} item{bar.stock.length === 1 ? '' : 's'} here. Tap one to take it.
          </p>
          <div className="tiles">
            {bar.stock.map((key, i) => (
              <ItemTile
                key={`${key}-${i}`}
                itemKey={key}
                selected={choosing === key}
                onClick={() => {
                  if (busy) return;
                  if (hasRoomFor(items, key)) onTake(key);
                  else setChoosing(choosing === key ? null : key);
                }}
              />
            ))}
          </div>
        </>
      )}
      {choosing && (
        <div className="inv-detail">
          <div>
            <strong>
              {itemIcon(choosing)} {itemName(choosing)}
            </strong>
            <div className="muted small">{describeItem(choosing)}</div>
            <div className="small">
              Your {slotOf(choosing) === 'hands' ? 'hands are' : 'backpack is'} full. Leave
              something here for it:
            </div>
          </div>
          <div className="row">
            {swapOptions.map((swap) => (
              <button
                key={swap}
                className="small"
                disabled={busy}
                onClick={() => {
                  onTake(choosing, swap);
                  setChoosing(null);
                }}
              >
                Swap {itemIcon(swap)} {itemName(swap)}
              </button>
            ))}
            <button className="ghost small" onClick={() => setChoosing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
