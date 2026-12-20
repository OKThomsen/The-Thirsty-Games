import { itemIcon, itemName, timeAgo } from '../format';
import type { GmBattle, Side } from '../types';

const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function status(b: GmBattle): string {
  const name = (s: Side) => (s === 'attacker' ? b.attacker.name : b.defender.name);
  if (b.status === 'pending') return `${b.attacker.name} challenges ${b.defender.name}…`;
  if (b.status === 'active') {
    return b.turn
      ? `Round ${b.round}: ${name(b.turn)} strikes`
      : `Round ${b.round}: picking weapons`;
  }
  const w = b.winner;
  if (b.outcome === 'killed' && w)
    return `☠ ${name(w)} killed ${name(w === 'attacker' ? 'defender' : 'attacker')}`;
  if (b.outcome === 'fled' && w)
    return `🏃 ${name(w === 'attacker' ? 'defender' : 'attacker')} got away`;
  if (b.outcome === 'cancelled') return 'Called off';
  return 'Stopped';
}

const weaponLabel = (key: string | null) => (key ? `${itemIcon(key)} ${itemName(key)}` : '…');

/**
 * Battles for the gamemaster and /live: open ones first with the latest rolls; finished ones
 * folded. `onStop` adds a stop button to open battles.
 */
export function BattleList({
  battles,
  onStop,
  finished = 5,
}: {
  battles: GmBattle[];
  onStop?: (id: number) => void;
  /** How many finished battles to list. */
  finished?: number;
}) {
  const open = battles.filter((b) => b.status !== 'ended');
  const done = battles.filter((b) => b.status === 'ended').slice(0, finished);
  if (open.length + done.length === 0) return <p className="muted small">No battles yet.</p>;
  return (
    <ul className="battle-list">
      {[...open, ...done].map((b) => {
        const name = (s: Side) => (s === 'attacker' ? b.attacker.name : b.defender.name);
        return (
          <li key={b.id} className={b.status === 'ended' ? 'muted' : ''}>
            <div className="row spread">
              <strong>
                ⚔ {b.attacker.name} <span className="small">{weaponLabel(b.attacker.weapon)}</span>{' '}
                vs {b.defender.name} <span className="small">{weaponLabel(b.defender.weapon)}</span>
              </strong>
              {onStop && b.status !== 'ended' && (
                <button className="ghost small" onClick={() => onStop(b.id)}>
                  Stop
                </button>
              )}
            </div>
            <div className="small">
              {status(b)} · {timeAgo(b.endedAt ?? b.createdAt)}
            </div>
            {b.status !== 'ended' &&
              b.log
                .slice(-3)
                .reverse()
                .map((e, i) => (
                  <div key={i} className="small muted">
                    {name(e.side)} {FACES[e.dice[0] - 1]}
                    {FACES[e.dice[1] - 1]}{' '}
                    {e.kind === 'hit'
                      ? `hit for ${e.damage} (${e.hp} HP left)`
                      : e.kind === 'miss'
                        ? 'missed'
                        : e.kind === 'fled'
                          ? 'fled'
                          : 'failed to flee'}
                  </div>
                ))}
          </li>
        );
      })}
    </ul>
  );
}
