import { computeRecap, itemByKey, type Recap } from '@thirsty/core';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  arenas,
  gameBattles,
  gameEvents,
  gameHotspots,
  gamePhotos,
  games,
  gameTrades,
  tributes,
  users,
} from '../db/schema.js';

type Game = typeof games.$inferSelect;

/** One line of a finished game's story. */
export interface Highlight {
  at: string;
  kind:
    | 'start'
    | 'end'
    | 'kill'
    | 'death'
    | 'escape'
    | 'fallen'
    | 'sponsor'
    | 'airdrop'
    | 'zone'
    | 'hazard'
    | 'gamemaker'
    | 'explosion'
    | 'airstrike'
    | 'trade'
    | 'photo';
  icon: string;
  text: string;
  /** Whose story it is (deaths, gifts). */
  tributeId?: number;
}

/** The public page of a finished game: everything that was secret can be told now. */
export async function buildRecap(db: Database, game: Game) {
  const rows = await db
    .select({ tribute: tributes, name: users.displayName })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(eq(tributes.gameId, game.id));
  const names = new Map(rows.map((r) => [r.tribute.id, r.name]));
  const name = (id: number | undefined) => (id !== undefined && names.get(id)) || 'someone';

  const battles = await db
    .select()
    .from(gameBattles)
    .where(eq(gameBattles.gameId, game.id))
    .orderBy(asc(gameBattles.id));
  const trades = await db
    .select()
    .from(gameTrades)
    .where(and(eq(gameTrades.gameId, game.id), eq(gameTrades.status, 'done')));
  const events = await db
    .select()
    .from(gameEvents)
    .where(
      and(
        eq(gameEvents.gameId, game.id),
        or(
          // Public news, and the sponsors' gifts (private while playing).
          and(
            isNull(gameEvents.tributeId),
            inArray(gameEvents.kind, [
              'fallen',
              'airdrop',
              'zone',
              'hazard',
              'gamemaker',
              'explosion',
              'airstrike',
            ]),
          ),
          eq(gameEvents.kind, 'sponsor'),
        ),
      ),
    )
    .orderBy(asc(gameEvents.id));

  const photos = await db
    .select()
    .from(gamePhotos)
    .where(eq(gamePhotos.gameId, game.id))
    .orderBy(asc(gamePhotos.createdAt));
  // Airdrops come and go: only the city's own places are on the recap's map.
  const bars = (
    await db.select().from(gameHotspots).where(eq(gameHotspots.gameId, game.id))
  ).filter((b) => b.kind !== 'airdrop');
  const placeName = (id: number) => bars.find((b) => b.id === id)?.name ?? 'a point of interest';

  const recap: Recap = computeRecap({
    startedAt: game.startedAt?.toISOString() ?? null,
    finishedAt: game.finishedAt?.toISOString() ?? null,
    tributes: rows.map(({ tribute: t, name }) => ({
      id: t.id,
      name,
      alive: t.alive,
      diedAt: t.diedAt?.toISOString() ?? null,
      death: t.death,
      stats: t.stats,
    })),
    battles: battles.map((b) => ({
      attackerId: b.attackerId,
      defenderId: b.defenderId,
      log: b.log,
      outcome: b.outcome,
      winner: b.winner,
      endedAt: b.endedAt?.toISOString() ?? null,
    })),
    gifts: events
      .filter((e) => e.kind === 'sponsor' && e.tributeId !== null)
      .map((e) => ({ tributeId: e.tributeId! })),
    trades: trades.map((t) => ({ fromId: t.fromId, toId: t.toId })),
    photos: photos.map((p) => ({ tributeId: p.tributeId })),
  });

  const highlights: Highlight[] = [];
  const add = (
    at: Date | null,
    kind: Highlight['kind'],
    icon: string,
    text: string,
    tributeId?: number,
  ) => {
    if (at) highlights.push({ at: at.toISOString(), kind, icon, text, tributeId });
  };
  add(game.startedAt, 'start', '📯', `The games began with ${rows.length} tributes.`);
  for (const b of battles) {
    if (!b.winner) continue;
    const winner = b.winner === 'attacker' ? b.attackerId : b.defenderId;
    const loser = b.winner === 'attacker' ? b.defenderId : b.attackerId;
    const rounds = `${b.round} round${b.round === 1 ? '' : 's'}`;
    if (b.outcome === 'killed') {
      const weapon = itemByKey([...b.log].reverse().find((e) => e.kind === 'hit')?.weapon ?? '');
      add(
        b.endedAt,
        'kill',
        '⚔',
        `${name(winner)} killed ${name(loser)}${weapon ? ` with ${weapon.icon} ${weapon.name.toLowerCase()}` : ''} after ${rounds}.`,
      );
    } else if (b.outcome === 'fled') {
      add(b.endedAt, 'escape', '🏃', `${name(loser)} escaped from ${name(winner)}.`);
    }
  }
  for (const { tribute: t } of rows) {
    if (t.alive || !t.death || t.death.cause === 'battle') continue;
    const by =
      t.death.cause === 'zone'
        ? 'was caught outside the arena'
        : t.death.cause === 'hazard'
          ? `was killed by ${t.death.detail ?? 'a hazard'}`
          : t.death.cause === 'explosion'
            ? `died when ${t.death.detail ?? 'a bar'} exploded`
            : t.death.cause === 'airstrike'
              ? `died in the airstrike on ${t.death.detail ?? 'a bar'}`
              : t.death.cause === 'mine'
                ? `stepped on a mine at ${t.death.detail ?? 'a bar'}`
                : 'was taken out by the Gamemakers';
    add(t.diedAt, 'death', '☠', `${name(t.id)} ${by}.`, t.id);
  }
  for (const e of events) {
    if (e.kind === 'fallen') {
      add(
        e.createdAt,
        'fallen',
        '🔔',
        `The fallen were announced: ${e.fallen.join(', ')}. ${e.remaining ?? '?'} remained.`,
      );
    } else if (e.kind === 'sponsor') {
      // "🪂 A sponsor sent you: Sword." → "A sponsor sent Anna: Sword."
      const text = (e.message ?? '')
        .replace(/^🪂\s*/, '')
        .replace('sent you', `sent ${name(e.tributeId ?? undefined)}`);
      add(e.createdAt, 'sponsor', '🪂', text, e.tributeId ?? undefined);
    } else if (e.message) {
      // News lines speak to the players ("Be inside it!"): keep the first sentence.
      const first = e.message.match(/^.*?[.!](?=\s|$)/)?.[0] ?? e.message;
      const icon =
        { airdrop: '📦', zone: '⭕', hazard: '☣', gamemaker: '🛠', explosion: '💥', airstrike: '✈' }[
          e.kind as string
        ] ?? '•';
      add(
        e.createdAt,
        e.kind as Highlight['kind'],
        icon,
        first.replace(/^\p{Extended_Pictographic}️?\s*/u, ''),
      );
    }
  }
  for (const t of trades)
    add(t.endedAt, 'trade', '🤝', `${name(t.fromId)} and ${name(t.toId)} made a trade.`);
  /** " at Bar X", " in Midtbyen" or nothing. */
  const whereTaken = (p: (typeof photos)[number]) =>
    p.hotspotId !== null ? ` at ${placeName(p.hotspotId)}` : p.district ? ` in ${p.district}` : '';
  for (const p of photos) {
    add(
      p.createdAt,
      'photo',
      p.type.startsWith('video/') ? '🎥' : '📸',
      `${name(p.tributeId)} ${p.type.startsWith('video/') ? 'filmed a video' : 'took a photo'}${whereTaken(p)}.`,
    );
  }
  const winners = recap.winners.map((id) => name(id));
  add(
    game.finishedAt,
    'end',
    '👑',
    winners.length === 1
      ? `${winners[0]} won the Thirsty Games!`
      : winners.length > 1
        ? `The games ended with ${winners.join(', ')} still standing.`
        : 'The games ended with no one left standing.',
  );
  highlights.sort((a, b) => a.at.localeCompare(b.at));

  const [arena] = game.arenaId
    ? await db.select({ name: arenas.name }).from(arenas).where(eq(arenas.id, game.arenaId))
    : [];
  return {
    game: {
      id: game.id,
      name: game.name,
      arenaName: arena?.name ?? null,
      startedAt: game.startedAt,
      finishedAt: game.finishedAt,
      zone: game.zone,
      cornucopia: game.cornucopia,
      hotspots: bars.map((b) => ({
        id: b.id,
        kind: b.kind,
        ruined: b.ruined,
        name: b.name,
        lat: b.lat,
        lng: b.lng,
        radiusM: b.radiusM,
      })),
    },
    ...recap,
    highlights,
    photos: photos.map((p) => ({
      id: p.id,
      tributeId: p.tributeId,
      type: p.type,
      place: p.hotspotId !== null ? placeName(p.hotspotId) : null,
      district: p.district,
      createdAt: p.createdAt.toISOString(),
    })),
    video: game.recap ? { type: game.recap.type, size: game.recap.size } : null,
  };
}
