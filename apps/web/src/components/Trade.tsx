import { useState } from 'react';
import { itemIcon, itemName } from '../format';
import type { MyTrade } from '../types';
import { ItemTile } from './Inventory';

export type TradeInput =
  | { action: 'offer'; items: string[] }
  | { action: 'confirm'; mine: string[]; theirs: string[] }
  | { action: 'cancel' };

/** Which of the carried items (by index) are on the table, matching duplicates in order. */
function offered(items: string[], offer: string[]): Set<number> {
  const left = [...offer];
  const chosen = new Set<number>();
  items.forEach((key, i) => {
    const at = left.indexOf(key);
    if (at !== -1) {
      chosen.add(i);
      left.splice(at, 1);
    }
  });
  return chosen;
}

const list = (items: string[]) =>
  items.length > 0 ? items.map((k) => `${itemIcon(k)} ${itemName(k)}`).join(', ') : 'nothing';

/**
 * The player's open trade: tap your own items to put them on the table, see theirs, and confirm.
 * Any change clears both confirmations, so nobody confirms something they didn't see.
 */
export function TradePanel({
  trade,
  items,
  busy,
  onAct,
}: {
  trade: MyTrade;
  items: string[];
  busy: boolean;
  onAct: (input: TradeInput) => void;
}) {
  const chosen = offered(items, trade.mine);
  const toggle = (i: number) => {
    const next = items.filter((_, j) => (j === i ? !chosen.has(j) : chosen.has(j)));
    onAct({ action: 'offer', items: next });
  };
  return (
    <section className="card trade">
      <h3>🤝 Trade with {trade.partner}</h3>
      <div>
        <strong className="small">You give</strong>{' '}
        <span className="muted small">(tap your items)</span>
        <div className="tiles">
          {items.map((key, i) => (
            <ItemTile
              key={`${key}-${i}`}
              itemKey={key}
              selected={chosen.has(i)}
              onClick={() => !busy && toggle(i)}
            />
          ))}
          {items.length === 0 && <p className="muted small">You carry nothing.</p>}
        </div>
      </div>
      <p>
        <strong className="small">You get:</strong> {list(trade.theirs)}
      </p>
      <p className="small">
        {trade.myOk ? '✅ You confirmed.' : '⬜ You haven’t confirmed.'}{' '}
        {trade.theirOk ? `✅ ${trade.partner} confirmed.` : `⬜ Waiting for ${trade.partner}.`}
      </p>
      <div className="row">
        <button
          className="primary"
          disabled={busy || trade.myOk || (trade.mine.length === 0 && trade.theirs.length === 0)}
          onClick={() => onAct({ action: 'confirm', mine: trade.mine, theirs: trade.theirs })}
        >
          Confirm trade
        </button>
        <button className="ghost" disabled={busy} onClick={() => onAct({ action: 'cancel' })}>
          Cancel
        </button>
      </div>
      <p className="muted small">Gifts work too: leave one side empty.</p>
    </section>
  );
}

/** Picks someone to trade with. */
export function StartTrade({
  tributes,
  busy,
  onStart,
}: {
  tributes: { id: number; name: string }[];
  busy: boolean;
  onStart: (tributeId: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [partner, setPartner] = useState<number | null>(null);
  if (!open) {
    return (
      <button className="fight-button" onClick={() => setOpen(true)}>
        🤝 Trade with a tribute
      </button>
    );
  }
  return (
    <section className="card">
      <h3>🤝 Trade with who?</h3>
      <select
        value={partner ?? ''}
        onChange={(e) => setPartner(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Choose…</option>
        {tributes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <div className="row">
        <button
          className="primary"
          disabled={busy || partner === null}
          onClick={() => partner !== null && onStart(partner)}
        >
          Start trade
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </section>
  );
}
