import { useRef, useState } from 'react';
import { formatClock } from '../../format';
import type { GameState } from '../../types';
import type { GameAction } from './GameTools';

const STATUS: Record<GameState['battleVideos'][number]['status'], string> = {
  recording: '🔴 Being filmed and sent…',
  processing: '⚙️ Converting…',
  ready: '',
};

/** Who fought whom in a battle, for labels. */
function fightName(state: GameState, battleId: number) {
  const b = state.battles.find((x) => x.id === battleId);
  return b ? `${b.attacker.name} vs ${b.defender.name}` : 'A battle';
}

/** Top of the game page: a battle video just became ready. */
export function NewBattleVideos({ state, act }: { state: GameState; act: GameAction }) {
  // Videos already ready when the page opened don't count as new.
  const seen = useRef<Set<number> | null>(null);
  seen.current ??= new Set(state.battleVideos.filter((v) => v.status === 'ready').map((v) => v.id));
  const [dismissed, setDismissed] = useState<number[]>([]);
  const fresh = state.battleVideos.filter(
    (v) => v.status === 'ready' && !seen.current!.has(v.id) && !dismissed.includes(v.id),
  );
  return fresh.map((v) => (
    <div key={v.id} className="card new-video">
      <span>
        🎥 New battle video: <strong>{fightName(state, v.battleId)}</strong>
      </span>
      <span className="row">
        <button
          className="primary small"
          onClick={() => {
            setDismissed([...dismissed, v.id]);
            act({ path: '/live-video', body: { videoId: v.id } });
          }}
        >
          📺 Play on /live
        </button>
        <button className="ghost small" onClick={() => setDismissed([...dismissed, v.id])}>
          ✕
        </button>
      </span>
    </div>
  ));
}

/** Fights filmed on the players' phones: watch them, and put one on /live. */
export function BattleVideos({ state, act }: { state: GameState; act: GameAction }) {
  if (state.battleVideos.length === 0) return null;
  const who = (id: number) => state.tributes.find((t) => t.id === id)?.name ?? '?';

  return (
    <>
      <h3>🎥 Battle videos ({state.battleVideos.length})</h3>
      <ul className="battle-videos">
        {state.battleVideos.map((v) => (
          <li key={v.id}>
            <div className="small">
              <strong>{fightName(state, v.battleId)}</strong> · filmed by {who(v.tributeId)} ·{' '}
              {formatClock(v.createdAt)}
              {state.liveVideo?.id === v.id && <span className="badge">on /live</span>}
            </div>
            {v.status === 'ready' ? (
              <>
                <video src={`/api/battle-videos/${v.id}`} controls preload="metadata" playsInline />
                <button
                  className="small"
                  onClick={() => act({ path: '/live-video', body: { videoId: v.id } })}
                >
                  📺 Play on /live
                </button>
              </>
            ) : (
              <p className="muted small">{STATUS[v.status]}</p>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
