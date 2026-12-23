import { afterTrade, withoutAll } from '@thirsty/core';
import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { gameBattles, gameEvents, gameTrades, tributes, users } from '../db/schema.js';
import { lockGame, tradeDistanceCheck, type Db } from './places.js';

export type TradeRow = typeof gameTrades.$inferSelect;
type TradeSide = 'from' | 'to';
export type TradeError =
  | 'busy'
  | 'not_available'
  | 'yourself'
  | 'in_battle'
  | 'no_trade'
  | 'not_carried'
  | 'changed'
  | 'they_cant'
  | 'no_position'
  | 'trade_too_far'
  | 'inventory_full';

const open = eq(gameTrades.status, 'open');
const involving = (id: number) => or(eq(gameTrades.fromId, id), eq(gameTrades.toId, id));

/** Calls off open trades that can't happen: someone died, or the game isn't running. */
export async function settleTrades(db: Db, gameId: number) {
  await db
    .update(gameTrades)
    .set({ status: 'cancelled', endedAt: new Date() })
    .where(
      and(
        eq(gameTrades.gameId, gameId),
        open,
        or(
          sql`exists (select 1 from games where games.id = ${gameTrades.gameId} and games.status <> 'running')`,
          sql`exists (select 1 from ${tributes} where ${tributes.id} in (${gameTrades.fromId}, ${gameTrades.toId}) and not ${tributes.alive})`,
        ),
      ),
    );
}

const fighting = (db: Db, ids: number[]) =>
  db
    .select({ id: gameBattles.id })
    .from(gameBattles)
    .where(
      and(
        eq(gameBattles.status, 'active'),
        or(inArray(gameBattles.attackerId, ids), inArray(gameBattles.defenderId, ids)),
      ),
    );

/** Opens a trade with another tribute close by (TRADE_DISTANCE_M). */
export async function proposeTrade(db: Database, gameId: number, fromId: number, toId: number) {
  if (fromId === toId) return 'yourself' as const;
  return db.transaction(async (tx): Promise<TradeError | TradeRow> => {
    await lockGame(tx, gameId);
    await settleTrades(tx, gameId);
    const people = await tx
      .select()
      .from(tributes)
      .where(and(inArray(tributes.id, [fromId, toId]), eq(tributes.gameId, gameId)));
    const me = people.find((p) => p.id === fromId)!;
    const partner = people.find((p) => p.id === toId);
    const busy = await tx
      .select({ fromId: gameTrades.fromId, toId: gameTrades.toId })
      .from(gameTrades)
      .where(and(eq(gameTrades.gameId, gameId), open, or(involving(fromId), involving(toId))));
    if (busy.some((t) => t.fromId === fromId || t.toId === fromId)) return 'busy';
    if ((await fighting(tx, [fromId])).length > 0) return 'in_battle';
    // Before anything about them: a secretly dead tribute far away must look like a living one.
    const apart = tradeDistanceCheck(me, partner);
    if (apart) return apart;
    // Dead, busy or fighting all look the same to players.
    if (!partner || !partner.alive || busy.length > 0 || (await fighting(tx, [toId])).length > 0) {
      return 'not_available';
    }
    const [row] = await tx.insert(gameTrades).values({ gameId, fromId, toId }).returning();
    return row!;
  });
}

export type TradeAction =
  | { kind: 'offer'; items: string[] }
  /** Confirms the trade exactly as the player saw it. */
  | { kind: 'confirm'; mine: string[]; theirs: string[] }
  | { kind: 'cancel' };

const sameItems = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** One player's move in their open trade. When both have confirmed, the items change hands. */
export async function tradeAct(db: Database, tributeId: number, action: TradeAction) {
  return db.transaction(async (tx): Promise<TradeError | TradeRow> => {
    const [found] = await tx
      .select()
      .from(gameTrades)
      .where(and(open, involving(tributeId)))
      .orderBy(desc(gameTrades.id))
      .limit(1);
    if (!found) return 'no_trade';
    await lockGame(tx, found.gameId);
    await settleTrades(tx, found.gameId);
    const [t] = await tx.select().from(gameTrades).where(eq(gameTrades.id, found.id));
    if (!t || t.status !== 'open') return 'no_trade';
    const side: TradeSide = t.fromId === tributeId ? 'from' : 'to';
    const mineKey = side === 'from' ? 'fromItems' : 'toItems';
    const people = await tx
      .select()
      .from(tributes)
      .where(inArray(tributes.id, [t.fromId, t.toId]));
    const me = people.find((p) => p.id === tributeId)!;
    const them = people.find((p) => p.id !== tributeId)!;
    const now = new Date();

    if (action.kind === 'cancel') {
      const [row] = await tx
        .update(gameTrades)
        .set({ status: 'cancelled', endedAt: now })
        .where(eq(gameTrades.id, t.id))
        .returning();
      return row!;
    }
    if (action.kind === 'offer') {
      if (!withoutAll(me.items, action.items)) return 'not_carried';
      // Any change means both look again.
      const [row] = await tx
        .update(gameTrades)
        .set({ [mineKey]: action.items, fromOk: false, toOk: false })
        .where(eq(gameTrades.id, t.id))
        .returning();
      return row!;
    }

    const mine = side === 'from' ? t.fromItems : t.toItems;
    const theirs = side === 'from' ? t.toItems : t.fromItems;
    if (!sameItems(mine, action.mine) || !sameItems(theirs, action.theirs)) return 'changed';
    if ((await fighting(tx, [t.fromId, t.toId])).length > 0) return 'in_battle';
    // Items change hands in person: they must still be together.
    const apart = tradeDistanceCheck(me, them);
    if (apart) return apart;
    const theirOk = side === 'from' ? t.toOk : t.fromOk;
    // Check it works for me now, and for them if this completes it.
    const myResult = afterTrade(me.items, mine, theirs);
    if (myResult === 'missing') return 'not_carried';
    if (myResult === 'full') return 'inventory_full';
    if (!theirOk) {
      const [row] = await tx
        .update(gameTrades)
        .set(side === 'from' ? { fromOk: true } : { toOk: true })
        .where(eq(gameTrades.id, t.id))
        .returning();
      return row!;
    }
    const theirResult = afterTrade(them.items, theirs, mine);
    if (typeof theirResult === 'string') {
      // They no longer carry it, or can't fit it: they need to look again.
      await tx
        .update(gameTrades)
        .set({ fromOk: false, toOk: false })
        .where(eq(gameTrades.id, t.id));
      return 'they_cant';
    }
    await tx.update(tributes).set({ items: myResult }).where(eq(tributes.id, me.id));
    await tx.update(tributes).set({ items: theirResult }).where(eq(tributes.id, them.id));
    const [row] = await tx
      .update(gameTrades)
      .set({ status: 'done', endedAt: now, fromOk: true, toOk: true })
      .where(eq(gameTrades.id, t.id))
      .returning();
    const names = await namesOf(tx, [me.id, them.id]);
    await tx.insert(gameEvents).values([
      {
        gameId: t.gameId,
        tributeId: me.id,
        kind: 'trade',
        message: `🤝 Trade with ${names.get(them.id)} done.`,
      },
      {
        gameId: t.gameId,
        tributeId: them.id,
        kind: 'trade',
        message: `🤝 Trade with ${names.get(me.id)} done.`,
      },
    ]);
    return row!;
  });
}

async function namesOf(db: Db, ids: number[]) {
  if (ids.length === 0) return new Map<number, string>();
  const rows = await db
    .select({ id: tributes.id, name: users.displayName })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(inArray(tributes.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** A player's open trade, as they see it. */
export async function myTrade(db: Database, gameId: number, tributeId: number) {
  await settleTrades(db, gameId);
  const [t] = await db
    .select()
    .from(gameTrades)
    .where(and(eq(gameTrades.gameId, gameId), open, involving(tributeId)))
    .limit(1);
  if (!t) return null;
  const side: TradeSide = t.fromId === tributeId ? 'from' : 'to';
  const names = await namesOf(db, [t.fromId, t.toId]);
  const theirId = side === 'from' ? t.toId : t.fromId;
  return {
    id: t.id,
    startedByMe: side === 'from',
    partner: names.get(theirId) ?? '?',
    mine: side === 'from' ? t.fromItems : t.toItems,
    theirs: side === 'from' ? t.toItems : t.fromItems,
    myOk: side === 'from' ? t.fromOk : t.toOk,
    theirOk: side === 'from' ? t.toOk : t.fromOk,
  };
}

/** Open and recent trades for the gamemaster. */
export async function tradesOf(db: Database, gameId: number) {
  await settleTrades(db, gameId);
  const rows = await db
    .select()
    .from(gameTrades)
    .where(and(eq(gameTrades.gameId, gameId), ne(gameTrades.status, 'cancelled')))
    .orderBy(desc(gameTrades.id))
    .limit(15);
  const names = await namesOf(db, [...new Set(rows.flatMap((t) => [t.fromId, t.toId]))]);
  return rows.map((t) => ({
    id: t.id,
    status: t.status,
    from: { name: names.get(t.fromId) ?? '?', items: t.fromItems, ok: t.fromOk },
    to: { name: names.get(t.toId) ?? '?', items: t.toItems, ok: t.toOk },
    createdAt: t.createdAt.toISOString(),
    endedAt: t.endedAt?.toISOString() ?? null,
  }));
}
