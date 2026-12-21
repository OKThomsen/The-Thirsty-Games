import {
  DEFAULT_LOOT_WEIGHTS,
  itemByKey,
  lootPercentages,
  lootWeightsFor,
  MAX_LOOT_WEIGHT,
  STOCK_KEYS,
  type HotspotKind,
  type LootChances,
} from '@thirsty/core';
import { useState } from 'react';

const KIND_LABEL: Record<HotspotKind, string> = {
  bar: '🍺 Bars',
  poi: '📸 Points of interest',
};

/** Both kinds at their current weights (the default table where none are set). */
export const fullChances = (loot: LootChances | null | undefined): LootChances => ({
  bar: { ...lootWeightsFor(loot, 'bar') },
  poi: { ...lootWeightsFor(loot, 'poi') },
});

const sameWeights = (a: Record<string, number>, b: Record<string, number>) =>
  STOCK_KEYS.every((k) => (a[k] ?? 0) === (b[k] ?? 0));

/**
 * The chances of each item turning up as random loot, separately for bars and points of interest.
 * A weight per item (0 = never); the percentage next to it is its share. Used in the arena
 * editor and, mid-game, on the game page (new places and airdrops roll with these).
 */
export function LootChancesPanel({
  value,
  onChange,
}: {
  value: LootChances | null | undefined;
  onChange: (next: LootChances) => void;
}) {
  const [kind, setKind] = useState<HotspotKind>('bar');
  const chances = fullChances(value);
  const weights = chances[kind];
  const percent = lootPercentages(weights);
  const set = (key: string, weight: number) =>
    onChange({ ...chances, [kind]: { ...weights, [key]: weight } });
  const isDefault = sameWeights(weights, DEFAULT_LOOT_WEIGHTS);
  return (
    <div className="loot-chances">
      <div className="row">
        {(['bar', 'poi'] as const).map((k) => (
          <button
            key={k}
            className={`small ${kind === k ? 'primary' : 'ghost'}`}
            onClick={() => setKind(k)}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <table className="loot-table">
        <thead>
          <tr>
            <th>Item</th>
            <th>Weight</th>
            <th>Chance</th>
          </tr>
        </thead>
        <tbody>
          {STOCK_KEYS.map((key) => {
            const item = itemByKey(key)!;
            const weight = weights[key] ?? 0;
            return (
              <tr key={key} className={weight === 0 ? 'off' : ''}>
                <td>
                  {item.icon} {item.name}
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    max={MAX_LOOT_WEIGHT}
                    value={weight}
                    aria-label={`${item.name} weight`}
                    onChange={(e) =>
                      set(
                        key,
                        Math.max(0, Math.min(MAX_LOOT_WEIGHT, Math.round(Number(e.target.value)))),
                      )
                    }
                  />
                </td>
                <td className="muted">{(percent[key] ?? 0).toFixed(0)} %</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="row spread">
        <span className="muted small">0 = never. All 0 falls back to the default.</span>
        <button
          className="ghost small"
          disabled={isDefault}
          onClick={() => onChange({ ...chances, [kind]: { ...DEFAULT_LOOT_WEIGHTS } })}
        >
          Reset to default
        </button>
      </div>
    </div>
  );
}
