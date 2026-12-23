import { timeAgo } from '../format';
import type { GameEvent } from '../types';

const ICON: Record<GameEvent['kind'], string> = {
  fallen: '💥',
  airdrop: '📦',
  sponsor: '🪂',
  hazard: '☣',
  zone: '⭕',
  damage: '🩸',
  gamemaker: '🛠',
  battle: '⚔',
  trade: '🤝',
  explosion: '💥',
  tracker: '📡',
  airstrike: '✈',
  mine: '💣',
  spycam: '📹',
  scanner: '🔍',
};

/** The message without the icon it opens with, when that's the one already shown beside it. */
function withoutIcon(event: GameEvent) {
  const icon = `${ICON[event.kind]} `;
  return event.message?.startsWith(icon) ? event.message.slice(icon.length) : event.message;
}

/** A news feed, newest first. `names` labels private news with whose it is (gamemaster view). */
export function News({
  news,
  limit = 10,
  names,
  isNew,
}: {
  news: GameEvent[];
  limit?: number;
  names?: Map<number, string>;
  isNew?: (event: GameEvent) => boolean;
}) {
  if (news.length === 0) return <p className="muted small">No news yet.</p>;
  return (
    <ul className="news">
      {news.slice(0, limit).map((e) => (
        <li
          key={e.id}
          className={`${e.tributeId !== null ? 'private' : ''} ${isNew?.(e) ? 'new' : ''}`}
        >
          <span className="news-icon">{ICON[e.kind]}</span>
          <span>
            {names && e.tributeId !== null && (
              <strong>To {names.get(e.tributeId) ?? 'a tribute'}: </strong>
            )}
            {withoutIcon(e)}
            <span className="muted small"> · {timeAgo(e.createdAt)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
