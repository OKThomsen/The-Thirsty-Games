import type { PlayerRecap } from '@thirsty/core';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { api, ApiError } from '../api';
import { Bars, BaseMap, Cornucopia, FitZone, Zone } from '../components/GameMap';
import { MediaPreview } from '../components/Media';
import { formatClock, formatDate, formatDistance, formatDuration, whereTaken } from '../format';
import type { PublicRecap } from '../types';

/** A finished game, for everyone: the winner, the recap video, awards, the table and the story. */
export function RecapPage() {
  const id = Number(useParams().id);
  const recap = useQuery({
    queryKey: ['public', 'game', id],
    queryFn: () => api<PublicRecap>(`/public/games/${id}`),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
  const data = recap.data;
  if (!data) {
    return (
      <main className="page">
        <Link to="/games">← All games</Link>
        <p className="muted">
          {recap.isError ? 'This game is not over yet, or it does not exist.' : 'Loading…'}
        </p>
      </main>
    );
  }
  const { game, players, awards, highlights, video } = data;
  const byId = new Map(players.map((p) => [p.id, p]));
  const name = (id: number | undefined) => (id !== undefined && byId.get(id)?.name) || 'someone';
  const winners = data.winners.map((w) => name(w));
  const duration =
    game.startedAt && game.finishedAt
      ? Date.parse(game.finishedAt) - Date.parse(game.startedAt)
      : null;

  const deathText = (p: PlayerRecap) => {
    if (p.alive) return 'Survived';
    switch (p.death?.cause) {
      case 'battle':
        return `Killed by ${name(p.death.by)}`;
      case 'zone':
        return 'Caught outside the arena';
      case 'hazard':
        return `Killed by ${p.death.detail ?? 'a hazard'}`;
      case 'explosion':
        return `Blown up at ${p.death.detail ?? 'a bar'}`;
      case 'airstrike':
        return `Killed in the airstrike on ${p.death.detail ?? 'a bar'}`;
      case 'mine':
        return `Stepped on a mine at ${p.death.detail ?? 'a bar'}`;
      case 'gamemaker':
        return 'Taken out by the Gamemakers';
      default:
        return 'Fell';
    }
  };

  return (
    <main className="page recap">
      <Link to="/games">← All games</Link>
      <header className="hero">
        <h1 className="title">{game.name}</h1>
        <p className="muted">
          {game.startedAt && formatDate(game.startedAt)}
          {game.arenaName && ` · ${game.arenaName}`}
          {duration !== null && ` · ${formatDuration(duration)}`}
          {` · ${players.length} tributes`}
        </p>
        <p className="winner-banner">
          {winners.length === 1
            ? `👑 ${winners[0]} won the Thirsty Games`
            : winners.length > 1
              ? `👑 Still standing: ${winners.join(', ')}`
              : '☠ No one survived'}
        </p>
      </header>

      {video && (
        <video
          className="recap-video"
          controls
          preload="metadata"
          src={`/api/public/games/${game.id}/video`}
        />
      )}

      {awards.length > 0 && (
        <>
          <h2>Awards</h2>
          <div className="awards">
            {awards.map((a) => (
              <div key={a.key} className="card award">
                <span className="award-icon">{a.icon}</span>
                <strong>{a.title}</strong>
                <span>{a.tributeIds.map((t) => name(t)).join(', ')}</span>
                <span className="muted small">{a.value}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <h2>Tributes</h2>
      <div className="table-wrap">
        <table className="stats">
          <thead>
            <tr>
              <th>#</th>
              <th>Tribute</th>
              <th title="Kills">🗡</th>
              <th title="Battles fought">⚔</th>
              <th title="Damage dealt / taken in battle">💥</th>
              <th title="Strikes that hit">🎯</th>
              <th title="Escapes">🏃</th>
              <th title="Bars visited">🍺</th>
              <th title="Distance walked">👟</th>
              <th title="Sponsor gifts">🪂</th>
              <th title="Photos at points of interest">📸</th>
              <th>Lasted</th>
              <th>Fate</th>
            </tr>
          </thead>
          <tbody>
            {players.map((p) => (
              <tr key={p.id} className={p.alive ? 'survivor' : ''}>
                <td>{p.place}</td>
                <td>
                  <strong>{p.name}</strong>
                </td>
                <td>{p.kills}</td>
                <td>{p.battles}</td>
                <td>
                  {p.damageDealt} / {p.damageTaken}
                </td>
                <td>
                  {p.hits + p.misses > 0
                    ? `${Math.round((100 * p.hits) / (p.hits + p.misses))}%`
                    : '–'}
                </td>
                <td>{p.escapes}</td>
                <td>{p.barsVisited}</td>
                <td>{formatDistance(p.walkedM)}</td>
                <td>{p.gifts}</td>
                <td>{p.photos}</td>
                <td>{p.survivedMs !== null ? formatDuration(p.survivedMs) : '–'}</td>
                <td className="small">{deathText(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data.photos.length > 0 && (
        <>
          <h2>Photos and videos</h2>
          <div className="photo-grid">
            {data.photos.map((p) => (
              <a key={p.id} href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer">
                <MediaPreview
                  id={p.id}
                  type={p.type}
                  alt={`${name(p.tributeId)}: ${whereTaken(p.place, p.district)}`}
                />
                <span className="small">
                  {name(p.tributeId)} · {whereTaken(p.place, p.district)} ·{' '}
                  {formatClock(p.createdAt)}
                </span>
              </a>
            ))}
          </div>
        </>
      )}

      <h2>How it went</h2>
      <ol className="timeline">
        {highlights.map((h, i) => (
          <li key={i} className={`hl-${h.kind}`}>
            <time>{formatClock(h.at)}</time>
            <span className="hl-icon">{h.icon}</span>
            <span>{h.text}</span>
          </li>
        ))}
      </ol>

      <h2>The arena</h2>
      <BaseMap className="map recap-map" center={game.zone.center}>
        <FitZone zone={game.zone} />
        <Zone zone={game.zone} />
        <Cornucopia position={game.cornucopia} />
        <Bars hotspots={game.hotspots} />
      </BaseMap>
    </main>
  );
}
