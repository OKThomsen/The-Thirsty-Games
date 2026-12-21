import {
  LOOT_WINDOW_MS,
  firstStriker,
  fleeSucceeds,
  isHit,
  other,
  startingWeapon,
  weaponChoices,
  weaponFor,
  type Dice,
  type Side,
} from '@thirsty/core';
import { and, desc, eq, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { freshPosition, leaveItems, lockGame, type Db, type Tx } from './places.js';
import { positionOf } from './state.js';
import {
  gameBattles,
  gameEvents,
  games,
  tributes,
  users,
  type BattleLogEntry,
} from '../db/schema.js';

export type BattleRow = typeof gameBattles.$inferSelect;
type Tribute = typeof tributes.$inferSelect;

/** What a player or the gamemaster asks a battle to do. */
export type BattleAction =
  | { kind: 'accept' }
  | { kind: 'cancel' }
  /**
   * Between rounds, either phone may set and confirm either fighter's weapon for the next round:
   * one phone can run the whole fight.
   */
  | { kind: 'weapon'; side: Side; weapon: string }
  | { kind: 'ready'; side: Side }
  /** `step`: the log length the roll was meant for, so a roll tapped in on both phones counts once. */
  | { kind: 'strike'; dice: Dice; step: number }
  | { kind: 'flee'; dice: Dice; step: number }
  | { kind: 'stop' };

export type BattleError =
  | 'no_battle'
  | 'not_your_turn'
  | 'wrong_phase'
  | 'not_carried'
  | 'busy'
  | 'not_available'
  | 'yourself'
  | 'stale';

const open = ne(gameBattles.status, 'ended');
const involving = (tributeId: number) =>
  or(eq(gameBattles.attackerId, tributeId), eq(gameBattles.defenderId, tributeId));

/**
 * Ends open battles that can't go on: a fighter died some other way (zone, hazard, the
 * gamemaker) or the game isn't running any more.
 */
export async function settleBattles(db: Db, gameId: number) {
  await db
    .update(gameBattles)
    .set({ status: 'ended', outcome: 'stopped', endedAt: new Date(), turn: null })
    .where(
      and(
        eq(gameBattles.gameId, gameId),
        open,
        or(
          sql`exists (select 1 from ${games} where ${games.id} = ${gameBattles.gameId} and ${games.status} <> 'running')`,
          sql`exists (select 1 from ${tributes} where ${tributes.id} in (${gameBattles.attackerId}, ${gameBattles.defenderId}) and not ${tributes.alive})`,
        ),
      ),
    );
}

/** Starts a challenge from one tribute to another. */
export async function challenge(
  db: Database,
  gameId: number,
  attackerId: number,
  defenderId: number,
): Promise<BattleError | BattleRow> {
  if (attackerId === defenderId) return 'yourself';
  return db.transaction(async (tx) => {
    await lockGame(tx, gameId);
    await settleBattles(tx, gameId);
    const [defender] = await tx
      .select()
      .from(tributes)
      .where(and(eq(tributes.id, defenderId), eq(tributes.gameId, gameId)));
    const busy = await tx
      .select({
        id: gameBattles.id,
        attackerId: gameBattles.attackerId,
        defenderId: gameBattles.defenderId,
      })
      .from(gameBattles)
      .where(
        and(eq(gameBattles.gameId, gameId), open, or(involving(attackerId), involving(defenderId))),
      );
    if (busy.some((b) => b.attackerId === attackerId || b.defenderId === attackerId)) return 'busy';
    // A fallen tribute and one already fighting look the same: players aren't told who is dead.
    if (!defender || !defender.alive || busy.length > 0) return 'not_available';
    const [row] = await tx
      .insert(gameBattles)
      .values({ gameId, attackerId, defenderId })
      .returning();
    return row!;
  });
}

/** The open battle of a tribute, if any. */
export async function openBattleOf(db: Db, tributeId: number) {
  const [row] = await db
    .select()
    .from(gameBattles)
    .where(and(open, involving(tributeId)))
    .orderBy(desc(gameBattles.id))
    .limit(1);
  return row ?? null;
}

/**
 * Applies one action to a battle. `actor` is the side of the player acting, or 'gamemaster'.
 * Everything happens under locks, so two phones tapping at once can't double a strike.
 */
export async function act(
  db: Database,
  battleId: number,
  actor: Side | 'gamemaster',
  action: BattleAction,
): Promise<BattleError | BattleRow> {
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(gameBattles).where(eq(gameBattles.id, battleId));
    if (!found) return 'no_battle';
    await lockGame(tx, found.gameId);
    await settleBattles(tx, found.gameId);
    const [row] = await tx.select().from(gameBattles).where(eq(gameBattles.id, battleId));
    if (!row || row.status === 'ended') return 'no_battle';
    const fighters = await tx
      .select()
      .from(tributes)
      .where(inArray(tributes.id, [row.attackerId, row.defenderId]));
    const fighter = (side: Side) =>
      fighters.find((t) => t.id === (side === 'attacker' ? row.attackerId : row.defenderId))!;
    /** Who strikes first in a round with these weapons, skipping a side that spent it fleeing. */
    const roundStart = (attackerWeapon: string, defenderWeapon: string, forfeit: Side | null) => {
      const first = firstStriker(
        weaponFor(attackerWeapon, fighter('attacker').items),
        weaponFor(defenderWeapon, fighter('defender').items),
      );
      return first === forfeit ? { turn: other(first), strikes: 1 } : { turn: first, strikes: 0 };
    };
    /** Both fighters' weapons as they begin fighting: their primary weapons. */
    const armed = () => ({
      attackerWeapon: startingWeapon(fighter('attacker').items, fighter('attacker').primaryWeapon),
      defenderWeapon: startingWeapon(fighter('defender').items, fighter('defender').primaryWeapon),
    });
    const b = row;
    const weapons = {
      attackerWeapon: b.attackerWeapon ?? armed().attackerWeapon,
      defenderWeapon: b.defenderWeapon ?? armed().defenderWeapon,
    };
    const now = new Date();
    const log = [...b.log];
    const entry = (e: Omit<BattleLogEntry, 'at' | 'round'>) =>
      log.push({ at: now.toISOString(), round: b.round, ...e });
    let change: Partial<BattleRow> = {};
    if ((action.kind === 'strike' || action.kind === 'flee') && action.step !== b.log.length)
      return 'stale';

    const end = (outcome: BattleRow['outcome'], winner: Side | null) => {
      change = { ...change, status: 'ended', outcome, winner, turn: null, endedAt: now };
    };
    /** After a strike or failed escape: the other side's strike, or the next round. */
    const advance = (by: Side) => {
      const strikes = b.strikes + 1;
      const next = other(by);
      if (strikes >= 2 || next === b.forfeit) {
        // The round is over: both pick and confirm their weapons for the next one.
        change = {
          ...change,
          round: b.round + 1,
          forfeit: null,
          turn: null,
          strikes: 0,
          attackerReady: false,
          defenderReady: false,
        };
      } else {
        change = { ...change, strikes, turn: next };
      }
    };

    switch (action.kind) {
      case 'stop':
        if (actor !== 'gamemaster') return 'not_your_turn';
        end('stopped', null);
        break;
      case 'cancel':
        if (actor !== 'attacker' || b.status !== 'pending') return 'wrong_phase';
        end('cancelled', null);
        break;
      case 'accept': {
        if (actor !== 'defender' || b.status !== 'pending') return 'wrong_phase';
        const w = armed();
        change = {
          status: 'active',
          ...w,
          ...roundStart(w.attackerWeapon, w.defenderWeapon, null),
        };
        break;
      }
      case 'weapon': {
        if (actor === 'gamemaster') return 'not_your_turn';
        // Weapons change only between rounds: round 1 is fought with the primary weapons.
        if (b.status !== 'active' || b.turn !== null) return 'wrong_phase';
        if (!weaponChoices(fighter(action.side).items).includes(action.weapon)) {
          return 'not_carried';
        }
        // Any change can change who strikes first: both confirm again.
        change = {
          ...weapons,
          [action.side === 'attacker' ? 'attackerWeapon' : 'defenderWeapon']: action.weapon,
          attackerReady: false,
          defenderReady: false,
        };
        break;
      }
      case 'ready': {
        if (actor === 'gamemaster') return 'not_your_turn';
        if (b.status !== 'active' || b.turn !== null) return 'wrong_phase';
        const attackerReady = b.attackerReady || action.side === 'attacker';
        const defenderReady = b.defenderReady || action.side === 'defender';
        change = { ...weapons, attackerReady, defenderReady };
        // Both confirmed: the round starts, the faster weapon first.
        if (attackerReady && defenderReady) {
          change = {
            ...change,
            ...roundStart(weapons.attackerWeapon, weapons.defenderWeapon, null),
          };
        }
        break;
      }
      case 'flee': {
        if (actor === 'gamemaster') return 'not_your_turn';
        const pending = b.status === 'pending';
        // The challenged answer on their own phone; in the fight, either phone taps in the roll.
        if (pending && actor !== 'defender') return 'not_your_turn';
        if (!pending && b.turn === null) return 'wrong_phase';
        const fleer: Side = pending ? 'defender' : b.turn!;
        const away = fleeSucceeds(action.dice);
        entry({ side: fleer, kind: away ? 'fled' : 'flee', dice: action.dice });
        if (away) end('fled', other(fleer));
        else if (pending) {
          // A failed escape from the challenge still starts the fight, without the defender's first strike.
          const w = armed();
          change = {
            status: 'active',
            forfeit: 'defender',
            ...w,
            ...roundStart(w.attackerWeapon, w.defenderWeapon, 'defender'),
          };
        } else advance(fleer);
        break;
      }
      case 'strike': {
        // Either phone may tap in the roll: it's the striker's dice either way.
        if (actor === 'gamemaster') return 'not_your_turn';
        if (b.status !== 'active' || b.turn === null) return 'wrong_phase';
        const striker = b.turn;
        const target = fighter(other(striker));
        const weapon = weaponFor(
          striker === 'attacker' ? b.attackerWeapon : b.defenderWeapon,
          fighter(striker).items,
        );
        if (isHit(weapon.hit, action.dice)) {
          const hp = Math.max(0, target.hp - weapon.damage);
          await tx
            .update(tributes)
            // The fallen drop everything: the winner loots it.
            .set({
              hp,
              ...(hp === 0
                ? {
                    alive: false,
                    diedAt: now,
                    death: { cause: 'battle' as const, by: fighter(striker).id },
                    items: [],
                    pendingItem: null,
                  }
                : {}),
            })
            .where(eq(tributes.id, target.id));
          entry({
            side: striker,
            kind: 'hit',
            dice: action.dice,
            weapon: weapon.key,
            damage: weapon.damage,
            hp,
          });
          if (hp === 0) {
            end('killed', striker);
            if (target.items.length > 0) change.spoils = target.items;
          } else advance(striker);
        } else {
          entry({ side: striker, kind: 'miss', dice: action.dice, weapon: weapon.key });
          advance(striker);
        }
        break;
      }
    }

    const [updated] = await tx
      .update(gameBattles)
      .set({ ...change, log })
      .where(eq(gameBattles.id, b.id))
      .returning();
    if (updated!.status === 'ended') await battleNews(tx, updated!, fighters);
    return updated!;
  });
}

/** Private news for both fighters about how it ended. Deaths stay secret from everyone else. */
async function battleNews(tx: Tx, b: BattleRow, fighters: Tribute[]) {
  const names = await namesOf(
    tx,
    fighters.map((t) => t.id),
  );
  const id = (side: Side) => (side === 'attacker' ? b.attackerId : b.defenderId);
  const name = (side: Side) => names.get(id(side)) ?? 'someone';
  const say = (side: Side, message: string) => ({
    gameId: b.gameId,
    tributeId: id(side),
    kind: 'battle' as const,
    message,
  });
  const w = b.winner;
  const lines =
    b.outcome === 'killed' && w
      ? [say(w, `⚔ You defeated ${name(other(w))}.`), say(other(w), `☠ ${name(w)} defeated you.`)]
      : b.outcome === 'fled' && w
        ? [
            say(other(w), `🏃 You got away from ${name(w)}.`),
            say(w, `🏃 ${name(other(w))} got away from you.`),
          ]
        : b.outcome === 'cancelled'
          ? [say('defender', `${name('attacker')} called off their challenge.`)]
          : b.outcome === 'stopped'
            ? [
                say('attacker', `The battle with ${name('defender')} is over.`),
                say('defender', `The battle with ${name('attacker')} is over.`),
              ]
            : [];
  if (lines.length > 0) await tx.insert(gameEvents).values(lines);
}

async function namesOf(db: Db, tributeIds: number[]) {
  if (tributeIds.length === 0) return new Map<number, string>();
  const rows = await db
    .select({ id: tributes.id, name: users.displayName })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(inArray(tributes.id, tributeIds));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** A battle as the gamemaster and /live see it: both names, everything in the open. */
export async function battlesOf(db: Database, gameId: number) {
  await settleBattles(db, gameId);
  const rows = await db
    .select()
    .from(gameBattles)
    .where(eq(gameBattles.gameId, gameId))
    .orderBy(desc(gameBattles.id))
    .limit(30);
  const names = await namesOf(db, [...new Set(rows.flatMap((b) => [b.attackerId, b.defenderId]))]);
  return rows.map((b) => ({
    ...battleOut(b),
    attacker: { id: b.attackerId, name: names.get(b.attackerId) ?? '?', weapon: b.attackerWeapon },
    defender: { id: b.defenderId, name: names.get(b.defenderId) ?? '?', weapon: b.defenderWeapon },
  }));
}

function battleOut(b: BattleRow) {
  return {
    id: b.id,
    status: b.status,
    round: b.round,
    turn: b.turn,
    forfeit: b.forfeit,
    log: b.log,
    outcome: b.outcome,
    winner: b.winner,
    createdAt: b.createdAt.toISOString(),
    endedAt: b.endedAt?.toISOString() ?? null,
  };
}

/** How long a finished battle still shows on the fighters' phones. */
const RECENT_MS = 10 * 60 * 1000;

/**
 * A player's view of their battle: open, or finished in the last few minutes so they see how it
 * went. Both fighters' weapons are open: they sit at the same table, often with one phone.
 */
export async function myBattle(db: Database, gameId: number, me: Tribute) {
  await settleBattles(db, gameId);
  const [b] = await db
    .select()
    .from(gameBattles)
    .where(
      and(
        involving(me.id),
        or(
          open,
          isNotNull(gameBattles.spoils),
          sql`${gameBattles.endedAt} > ${new Date(Date.now() - RECENT_MS)}`,
        ),
      ),
    )
    .orderBy(desc(gameBattles.id))
    .limit(1);
  if (!b) return null;
  const mySide: Side = b.attackerId === me.id ? 'attacker' : 'defender';
  const rows = await db
    .select({ tribute: tributes, name: users.displayName })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(inArray(tributes.id, [b.attackerId, b.defenderId]));
  const fighterOut = (side: Side) => {
    const found = rows.find(
      (r) => r.tribute.id === (side === 'attacker' ? b.attackerId : b.defenderId),
    );
    const items = found?.tribute.items ?? [];
    const key = side === 'attacker' ? b.attackerWeapon : b.defenderWeapon;
    const primary = found?.tribute.primaryWeapon ?? null;
    return {
      name: found?.name ?? '?',
      hp: found?.tribute.hp ?? 0,
      maxHp: found?.tribute.maxHp ?? 0,
      // What they hold (fists if it's gone from their hands), and what they could switch to.
      weapon: weaponFor(key ?? startingWeapon(items, primary), items).key,
      weapons: weaponChoices(items),
      // Between rounds: whether this side has confirmed its weapon for the next round.
      ready: side === 'attacker' ? b.attackerReady : b.defenderReady,
    };
  };
  return {
    ...battleOut(b),
    side: mySide,
    attacker: fighterOut('attacker'),
    defender: fighterOut('defender'),
    // Only the winner sees what the fallen left, until they move on.
    spoils: b.winner === mySide ? b.spoils : null,
    lootUntil:
      b.spoils && b.endedAt ? new Date(b.endedAt.getTime() + LOOT_WINDOW_MS).toISOString() : null,
  };
}

/**
 * Leaves what the winner didn't loot where the fight was: in the bar's stock, or a cache on the
 * ground. Where is the winner's fresh position, else the fallen's last, else the winner's last.
 * Returns where it went, for the winner's news.
 */
export async function releaseSpoils(tx: Tx, b: BattleRow) {
  if (!b.spoils) return null;
  const fighters = await tx
    .select()
    .from(tributes)
    .where(inArray(tributes.id, [b.attackerId, b.defenderId]));
  const winner = fighters.find(
    (t) => t.id === (b.winner === 'attacker' ? b.attackerId : b.defenderId),
  );
  const loser = fighters.find((t) => t !== winner);
  const spot =
    (winner && freshPosition(winner)) ??
    (loser && positionOf(loser)) ??
    (winner && positionOf(winner)) ??
    null;
  await tx.update(gameBattles).set({ spoils: null }).where(eq(gameBattles.id, b.id));
  // Nowhere known to leave them: they're lost.
  return spot ? leaveItems(tx, b.gameId, b.spoils, spot) : null;
}

/** The winner is done looting. */
export async function finishLooting(db: Database, battleId: number) {
  return db.transaction(async (tx) => {
    const [b] = await tx
      .select()
      .from(gameBattles)
      .where(eq(gameBattles.id, battleId))
      .for('update');
    if (!b) return null;
    await lockGame(tx, b.gameId);
    return releaseSpoils(tx, b);
  });
}

/** Leaves the loot of fights whose winner didn't finish in time. Returns the games touched. */
export async function releaseExpiredSpoils(db: Database, now = new Date()) {
  const expired = await db
    .select()
    .from(gameBattles)
    .where(
      and(
        isNotNull(gameBattles.spoils),
        lt(gameBattles.endedAt, new Date(now.getTime() - LOOT_WINDOW_MS)),
      ),
    );
  for (const b of expired) await finishLooting(db, b.id);
  return [...new Set(expired.map((b) => b.gameId))];
}
