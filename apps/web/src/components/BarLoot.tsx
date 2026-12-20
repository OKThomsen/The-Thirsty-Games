import { hasRoomFor, inSlot, slotOf } from '@thirsty/core';
import { useState, type ReactNode } from 'react';
import { describeItem, itemIcon, itemName } from '../format';
import { ItemTile } from './Inventory';

/**
 * A pile of items the player can take from: a bar's stock, a cache on the ground, or what the
 * fallen left. Tap to take; with no room, pick what to leave here in its place.
 */
export function LootPile({
  title,
  empty,
  stock,
  items,
  busy,
  onTake,
  className = '',
  children,
}: {
  title: ReactNode;
  /** Shown when nothing is left. */
  empty: string;
  stock: string[];
  /** What the player carries. */
  items: string[];
  busy: boolean;
  onTake: (item: string, swap?: string) => void;
  className?: string;
  children?: ReactNode;
}) {
  const [choosing, setChoosing] = useState<string | null>(null);
  const swapOptions = choosing ? [...new Set(inSlot(items, slotOf(choosing)))] : [];
  return (
    <section className={`card ${className}`}>
      <h3>{title}</h3>
      {stock.length === 0 ? (
        <p className="muted small">{empty}</p>
      ) : (
        <>
          <p className="muted small">
            {stock.length} item{stock.length === 1 ? '' : 's'} here. Tap one to take it.
          </p>
          <div className="tiles">
            {stock.map((key, i) => (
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
      {children}
    </section>
  );
}
