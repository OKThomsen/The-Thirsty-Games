import type { LatLng } from './geo.js';

/** How a tribute died. */
export type DeathCause =
  'battle' | 'zone' | 'hazard' | 'explosion' | 'airstrike' | 'mine' | 'gamemaker';

export interface Death {
  cause: DeathCause;
  /** The tribute who killed them (battles). */
  by?: number;
  /** What killed them, e.g. a hazard's name. */
  detail?: string;
}

/** Counters kept on each tribute during a game, for the recap. All optional: old games lack them. */
export interface TributeStats {
  zoneDamage?: number;
  hazardDamage?: number;
  /** HP gained from healing supplies. */
  healed?: number;
  /** Items picked up at bars, from caches and from the fallen. */
  itemsTaken?: number;
  /** Metres walked (counted in steps of at least WALK_STEP_M, so GPS jitter doesn't add up). */
  walkedM?: number;
  /** Ids of the bars (game hotspots) they have been at. */
  bars?: number[];
  /** Where the last counted step ended. */
  anchor?: LatLng;
}

/** Movement shorter than this from the last counted point is ignored as GPS jitter. */
export const WALK_STEP_M = 25;
/** Jumps longer than this (a bad fix, a test location) aren't counted as walking. */
export const WALK_JUMP_M = 3000;
/** Fixes less accurate than this don't count for walking. */
export const WALK_MAX_ACCURACY_M = 50;

/** The input for one tribute. */
export interface RecapTribute {
  id: number;
  name: string;
  alive: boolean;
  diedAt: string | null;
  death: Death | null;
  stats: TributeStats;
}

export interface RecapBattle {
  attackerId: number;
  defenderId: number;
  log: {
    side: 'attacker' | 'defender';
    kind: 'hit' | 'miss' | 'flee' | 'fled';
    dice: [number, number];
    damage?: number;
  }[];
  outcome: 'killed' | 'fled' | 'cancelled' | 'stopped' | null;
  winner: 'attacker' | 'defender' | null;
  endedAt: string | null;
}

export interface RecapInput {
  startedAt: string | null;
  finishedAt: string | null;
  tributes: RecapTribute[];
  battles: RecapBattle[];
  /** One entry per sponsor gift. */
  gifts: { tributeId: number }[];
  /** Completed trades. */
  trades: { fromId: number; toId: number }[];
  /** Photos taken at points of interest. */
  photos?: { tributeId: number }[];
}

export interface PlayerRecap {
  id: number;
  name: string;
  /** 1 for the survivors; then by how long they lasted. */
  place: number;
  alive: boolean;
  /** From the start until death (or the end, for survivors). */
  survivedMs: number | null;
  death: Death | null;
  kills: number;
  battles: number;
  battlesWon: number;
  escapes: number;
  failedEscapes: number;
  hits: number;
  misses: number;
  damageDealt: number;
  damageTaken: number;
  doubles: number;
  snakeEyes: number;
  boxcars: number;
  gifts: number;
  trades: number;
  zoneDamage: number;
  hazardDamage: number;
  healed: number;
  itemsTaken: number;
  walkedM: number;
  barsVisited: number;
  photos: number;
}

export interface Award {
  key: string;
  icon: string;
  title: string;
  /** Who earned it; several on a tie. */
  tributeIds: number[];
  /** What it's for, e.g. "3 kills". */
  value: string;
}

export interface Recap {
  players: PlayerRecap[];
  /** Ids of the survivors when the game ended. One: the winner. */
  winners: number[];
  awards: Award[];
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Stats, placings and awards for a finished game. Pure, so it can be tested. */
export function computeRecap(input: RecapInput): Recap {
  const start = input.startedAt ? Date.parse(input.startedAt) : null;
  const end = input.finishedAt ? Date.parse(input.finishedAt) : null;
  const players = new Map<number, PlayerRecap>();
  for (const t of input.tributes) {
    const until = t.alive ? end : t.diedAt ? Date.parse(t.diedAt) : null;
    players.set(t.id, {
      id: t.id,
      name: t.name,
      place: 0,
      alive: t.alive,
      survivedMs: start !== null && until !== null ? Math.max(0, until - start) : null,
      death: t.alive ? null : t.death,
      kills: 0,
      battles: 0,
      battlesWon: 0,
      escapes: 0,
      failedEscapes: 0,
      hits: 0,
      misses: 0,
      damageDealt: 0,
      damageTaken: 0,
      doubles: 0,
      snakeEyes: 0,
      boxcars: 0,
      gifts: 0,
      trades: 0,
      zoneDamage: t.stats.zoneDamage ?? 0,
      hazardDamage: t.stats.hazardDamage ?? 0,
      healed: t.stats.healed ?? 0,
      itemsTaken: t.stats.itemsTaken ?? 0,
      walkedM: Math.round(t.stats.walkedM ?? 0),
      barsVisited: t.stats.bars?.length ?? 0,
      photos: 0,
    });
  }

  let firstBlood: { at: number; killer: number } | null = null;
  for (const b of input.battles) {
    const side = { attacker: players.get(b.attackerId), defender: players.get(b.defenderId) };
    // A challenge called off before anything happened wasn't a battle.
    if (b.outcome === 'cancelled' && b.log.length === 0) continue;
    if (side.attacker) side.attacker.battles++;
    if (side.defender) side.defender.battles++;
    for (const e of b.log) {
      const me = side[e.side];
      const them = side[e.side === 'attacker' ? 'defender' : 'attacker'];
      if (!me) continue;
      const [a, c] = e.dice;
      if (a === c) me.doubles++;
      if (a === 1 && c === 1) me.snakeEyes++;
      if (a === 6 && c === 6) me.boxcars++;
      if (e.kind === 'hit') {
        me.hits++;
        me.damageDealt += e.damage ?? 0;
        if (them) them.damageTaken += e.damage ?? 0;
      } else if (e.kind === 'miss') me.misses++;
      else if (e.kind === 'flee') me.failedEscapes++;
      else me.escapes++;
    }
    if (b.winner && (b.outcome === 'killed' || b.outcome === 'fled')) {
      const winner = side[b.winner];
      if (winner && b.outcome === 'killed') {
        winner.kills++;
        winner.battlesWon++;
        const at = b.endedAt ? Date.parse(b.endedAt) : Infinity;
        if (!firstBlood || at < firstBlood.at) firstBlood = { at, killer: winner.id };
      }
    }
  }
  for (const g of input.gifts) {
    const p = players.get(g.tributeId);
    if (p) p.gifts++;
  }
  for (const ph of input.photos ?? []) {
    const p = players.get(ph.tributeId);
    if (p) p.photos++;
  }
  for (const t of input.trades) {
    for (const id of [t.fromId, t.toId]) {
      const p = players.get(id);
      if (p) p.trades++;
    }
  }

  // Places: survivors share first; the fallen are ranked by how long they lasted.
  const list = [...players.values()];
  const lasted = (p: PlayerRecap) => (p.alive ? Infinity : (p.survivedMs ?? -1));
  for (const p of list) p.place = 1 + list.filter((q) => lasted(q) > lasted(p)).length;
  list.sort((a, b) => a.place - b.place || a.name.localeCompare(b.name));

  const awards: Award[] = [];
  /** The award goes to whoever has the most (all of them on a tie); none when nobody scored. */
  const most = (
    key: string,
    icon: string,
    title: string,
    score: (p: PlayerRecap) => number,
    value: (n: number) => string,
    among = list,
  ) => {
    const best = Math.max(0, ...among.map(score));
    if (best <= 0) return;
    awards.push({
      key,
      icon,
      title,
      tributeIds: among.filter((p) => score(p) === best).map((p) => p.id),
      value: value(best),
    });
  };
  if (firstBlood) {
    awards.push({
      key: 'first_blood',
      icon: '🩸',
      title: 'First blood',
      tributeIds: [firstBlood.killer],
      value: 'The first kill of the games',
    });
  }
  most(
    'kills',
    '🗡',
    'Most kills',
    (p) => p.kills,
    (n) => plural(n, 'kill'),
  );
  most(
    'damage',
    '🔥',
    'Heavy hitter',
    (p) => p.damageDealt,
    (n) => `${n} damage dealt`,
  );
  const strikers = list.filter((p) => p.hits + p.misses >= 3);
  most(
    'aim',
    '🎯',
    'Sharpshooter',
    (p) => Math.round((100 * p.hits) / (p.hits + p.misses)),
    (n) => `${n}% of strikes hit`,
    strikers,
  );
  most(
    'tank',
    '🥊',
    'Punching bag',
    (p) => p.damageTaken,
    (n) => `${n} damage taken in battle`,
  );
  most(
    'escapes',
    '🏃',
    'Escape artist',
    (p) => p.escapes,
    (n) => plural(n, 'escape'),
  );
  most(
    'doubles',
    '🎲',
    'Lucky dice',
    (p) => p.doubles,
    (n) => plural(n, 'double'),
  );
  most(
    'snake_eyes',
    '🐍',
    'Snake eyes',
    (p) => p.snakeEyes,
    (n) => `Rolled 1 + 1 ${plural(n, 'time')}`,
  );
  most(
    'gifts',
    '🪂',
    "Sponsors' darling",
    (p) => p.gifts,
    (n) => plural(n, 'gift'),
  );
  most(
    'bars',
    '🍺',
    'Bar crawler',
    (p) => p.barsVisited,
    (n) => plural(n, 'bar') + ' visited',
  );
  most(
    'walked',
    '👟',
    'Marathon',
    (p) => p.walkedM,
    (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)} km` : `${n} m`) + ' walked',
  );
  most(
    'photos',
    '📸',
    'Paparazzi',
    (p) => p.photos,
    (n) => plural(n, 'photo') + ' taken',
  );
  most(
    'hoarder',
    '🎒',
    'Hoarder',
    (p) => p.itemsTaken,
    (n) => plural(n, 'item') + ' picked up',
  );
  most(
    'medic',
    '💊',
    'Medic',
    (p) => p.healed,
    (n) => `${n} HP healed`,
  );
  most(
    'trades',
    '🤝',
    'Dealmaker',
    (p) => p.trades,
    (n) => plural(n, 'trade'),
  );
  most(
    'tourist',
    '☣',
    'Danger tourist',
    (p) => p.zoneDamage + p.hazardDamage,
    (n) => `${n} damage from the zone and hazards`,
  );
  // Only worth a mention when there was killing going on.
  const pacifists = list.some((p) => p.kills > 0) ? list.filter((p) => p.kills === 0) : [];
  const calm = pacifists.length > 0 ? Math.min(...pacifists.map((p) => p.place)) : null;
  if (calm !== null) {
    awards.push({
      key: 'pacifist',
      icon: '🕊',
      title: 'Pacifist',
      tributeIds: pacifists.filter((p) => p.place === calm).map((p) => p.id),
      value: 'Lasted longest without a kill',
    });
  }

  return { players: list, winners: list.filter((p) => p.alive).map((p) => p.id), awards };
}
