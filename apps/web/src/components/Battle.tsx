import {
  describeHit,
  DEFAULT_WEAPON,
  FLEE_TARGET,
  itemByKey,
  speedEdge,
  type Weapon,
} from '@thirsty/core';
import { Fragment, useState } from 'react';
import { itemIcon, itemName } from '../format';
import type { BattleFighter, BattleLogEntry, MyBattle, Side } from '../types';
import { LootPile } from './BarLoot';
import { FightCamera } from './FightCamera';
import { HpBar } from './HpBar';

const clock = (iso: string) =>
  `at ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const weapon = (key: string | null) =>
  (itemByKey(key ?? DEFAULT_WEAPON) ?? itemByKey(DEFAULT_WEAPON)) as Weapon;

/**
 * The six die faces and a clear button. Tap what the two dice show; tapping the same face twice
 * means both dice show it. A third tap starts a new roll.
 */
export function DicePad({
  dice,
  onChange,
}: {
  dice: number[];
  onChange: (dice: number[]) => void;
}) {
  return (
    <div className="dice-pad">
      {FACES.map((face, i) => {
        const n = dice.filter((d) => d === i + 1).length;
        return (
          <button
            key={i}
            className={`die ${n > 0 ? 'selected' : ''}`}
            aria-label={`${i + 1}${n > 0 ? ` (${n} picked)` : ''}`}
            onClick={() => onChange(dice.length >= 2 ? [i + 1] : [...dice, i + 1])}
          >
            {face}
            {n === 2 && <span className="die-count">×2</span>}
          </button>
        );
      })}
      <button className="die-clear" disabled={dice.length === 0} onClick={() => onChange([])}>
        Clear
      </button>
    </div>
  );
}

const rollText = (dice: number[]) =>
  dice.length === 2 ? `${dice[0]} + ${dice[1]} = ${dice[0]! + dice[1]!}` : 'tap two dice';

export type BattleInput =
  | { action: 'accept' | 'cancel' }
  | { action: 'weapon'; side: Side; weapon: string }
  | { action: 'ready'; side: Side }
  | { action: 'strike' | 'flee'; dice: [number, number]; step: number };

/** What happened, newest first, in plain words. */
function BattleLog({ log, name }: { log: BattleLogEntry[]; name: (side: Side) => string }) {
  if (log.length === 0) return null;
  return (
    <ol className="battle-log">
      {[...log].reverse().map((e, i) => (
        <li key={i}>
          <span className="muted small">R{e.round}</span> {name(e.side)} rolled{' '}
          {FACES[e.dice[0] - 1]}
          {FACES[e.dice[1] - 1]}{' '}
          {e.kind === 'hit' && (
            <>
              with the {itemIcon(e.weapon!)} {itemName(e.weapon!)}:{' '}
              <strong>hit for {e.damage}</strong> ({e.hp} HP left)
            </>
          )}
          {e.kind === 'miss' && (
            <>
              with the {itemIcon(e.weapon!)} {itemName(e.weapon!)}: miss
            </>
          )}
          {e.kind === 'flee' && <>trying to flee: caught!</>}
          {e.kind === 'fled' && <>and got away 🏃</>}
        </li>
      ))}
    </ol>
  );
}

/**
 * The two weapons a fighter chooses between: what's in their hands, fists filling an empty hand
 * (or shown when fists are what they used last).
 */
const twoWeapons = (fighter: BattleFighter) => {
  const hands = fighter.weapons.filter((k) => k !== DEFAULT_WEAPON);
  return hands.length < 2 || !hands.includes(fighter.weapon) ? [DEFAULT_WEAPON, ...hands] : hands;
};

/**
 * One fighter's half of the table: their weapons (the held one lit, with what it needs to hit),
 * their name and HP. The side whose turn it is lights up and holds the strike and flee buttons.
 */
function FighterSide({
  fighter,
  role,
  isMe,
  turn,
  choosing,
  forfeit,
  dice,
  busy,
  onWeapon,
  onReady,
  onRoll,
}: {
  fighter: BattleFighter;
  role: string;
  isMe: boolean;
  turn: boolean;
  /** Between rounds: weapons can be picked, then confirmed. */
  choosing: boolean;
  forfeit: boolean;
  dice: number[];
  busy: boolean;
  onWeapon: (key: string) => void;
  onReady: () => void;
  onRoll: (action: 'strike' | 'flee') => void;
}) {
  const held = weapon(fighter.weapon);
  const ready = dice.length === 2;
  const lit = turn || (choosing && !fighter.ready);
  return (
    <section className={`duel-side ${lit ? 'turn' : 'waiting'}`}>
      <div className="duel-weapons">
        {twoWeapons(fighter).map((key) => {
          const w = weapon(key);
          return (
            <button
              key={key}
              className={`duel-weapon ${key === fighter.weapon ? 'selected' : ''}`}
              // Weapons stay put during a round: they change between rounds.
              disabled={busy || !choosing || (key !== fighter.weapon && fighter.ready)}
              onClick={() => key !== fighter.weapon && onWeapon(key)}
            >
              <span className="duel-weapon-icon">{w.icon}</span>
              <span>{w.name}</span>
              <span className="tile-stats">
                ⚡{w.speed} · 💥{w.damage}
              </span>
            </button>
          );
        })}
      </div>
      {!choosing && (
        <p className="duel-hit">
          Hits on <strong>{describeHit(held.hit)}</strong>
        </p>
      )}
      <div className="duel-name">
        <strong>{fighter.name}</strong>
        <span className="muted small">
          {role}
          {isMe && ' · you'}
        </span>
      </div>
      {!choosing && <HpBar hp={fighter.hp} maxHp={fighter.maxHp} />}
      {turn && (
        <div className="duel-actions">
          <button className="primary" disabled={busy || !ready} onClick={() => onRoll('strike')}>
            ⚔ Strike: {rollText(dice)}
          </button>
          <button className="small" disabled={busy || !ready} onClick={() => onRoll('flee')}>
            🏃 Flee instead ({FLEE_TARGET}+)
          </button>
        </div>
      )}
      {choosing &&
        (fighter.ready ? (
          <p className="duel-ready">✓ {held.name} confirmed</p>
        ) : (
          <button className="primary" disabled={busy} onClick={onReady}>
            ✓ Confirm {held.icon} {held.name}
          </button>
        ))}
      {forfeit && !turn && !choosing && (
        <p className="muted small">Lost this round’s strike trying to flee.</p>
      )}
    </section>
  );
}

/**
 * The player's battle, full screen: the challenge, the fight at the table (one phone is enough:
 * it can set both fighters' weapons and tap in both rolls), and how it ended.
 */
export function BattleScreen({
  battle,
  me,
  busy,
  error,
  onAct,
  onClose,
  onLoot,
  lootError,
  lootBusy,
}: {
  battle: MyBattle;
  me: { name: string; hp: number; maxHp: number; items: string[] };
  busy: boolean;
  error: string | null;
  onAct: (input: BattleInput) => void;
  onClose: () => void;
  /** Takes an item from the fallen (winner only). */
  onLoot: (item: string, swap?: string) => void;
  lootError: string | null;
  lootBusy: boolean;
}) {
  const step = battle.log.length;
  // The roll being tapped in belongs to this step: it clears itself once the roll is in.
  const [roll, setRoll] = useState<{ step: number; dice: number[] }>({ step, dice: [] });
  const dice = roll.step === step ? roll.dice : [];
  const setDice = (next: number[]) => setRoll({ step, dice: next });
  const { side } = battle;
  const fighterOf = (s: Side) => (s === 'attacker' ? battle.attacker : battle.defender);
  const them = fighterOf(side === 'attacker' ? 'defender' : 'attacker').name;
  const name = (s: Side) => (s === side ? 'You' : fighterOf(s).name);
  const send = (action: 'strike' | 'flee') => {
    if (dice.length === 2) onAct({ action, dice: [dice[0]!, dice[1]!], step });
  };
  const fleeHint = `Roll ${FLEE_TARGET} or more to get away`;

  let body: React.ReactNode;
  if (battle.status === 'ended') {
    const won = battle.winner === side;
    const title =
      battle.outcome === 'killed'
        ? won
          ? `🏆 You defeated ${them}!`
          : `☠ ${them} defeated you.`
        : battle.outcome === 'fled'
          ? won
            ? `🏃 ${them} got away.`
            : `🏃 You got away from ${them}!`
          : battle.outcome === 'cancelled'
            ? side === 'attacker'
              ? 'You called off the challenge.'
              : `${them} called off the challenge.`
            : 'The battle is over.';
    body = (
      <>
        <h2>{title}</h2>
        {battle.outcome === 'killed' && !won && <p>Join the gamemaster for a drink.</p>}
        {battle.spoils && (
          <>
            {lootError && <p className="error">{lootError}</p>}
            <LootPile
              title={`💰 Loot ${them}`}
              empty="Nothing left."
              stock={battle.spoils}
              items={me.items}
              busy={lootBusy}
              onTake={onLoot}
            >
              <p className="muted small">
                Whatever you leave stays here: in the bar if you’re at one, otherwise on the ground
                for anyone who comes close.
                {battle.lootUntil && ` Left automatically ${clock(battle.lootUntil)}.`}
              </p>
            </LootPile>
          </>
        )}
        <button className="primary" onClick={onClose}>
          {battle.spoils && battle.spoils.length > 0 ? 'Done: leave the rest' : 'Close'}
        </button>
      </>
    );
  } else if (battle.status === 'pending') {
    body =
      side === 'attacker' ? (
        <>
          <h2>⚔ You challenged {them}</h2>
          <p className="muted">Waiting for them to accept on their phone…</p>
          <button disabled={busy} onClick={() => onAct({ action: 'cancel' })}>
            Call it off
          </button>
        </>
      ) : (
        <>
          <h2>⚔ {them} challenges you!</h2>
          <button
            className="primary big"
            disabled={busy}
            onClick={() => onAct({ action: 'accept' })}
          >
            Fight
          </button>
          <p className="small">
            Or try to flee: {fleeHint}. If you fail, the fight starts and you lose your first
            strike.
          </p>
          <DicePad dice={dice} onChange={setDice} />
          <button disabled={busy || dice.length !== 2} onClick={() => send('flee')}>
            🏃 Try to flee: {rollText(dice)}
          </button>
        </>
      );
  } else {
    const choosing = battle.turn === null;
    const edge = speedEdge(weapon(battle.attacker.weapon), weapon(battle.defender.weapon));
    body = (
      <>
        <p className="duel-round">
          Round {battle.round}
          {choosing
            ? ' · pick your weapons, then confirm'
            : battle.round === 1
              ? ' · primary weapons'
              : ''}
          {battle.turn && (
            <> · {name(battle.turn) === 'You' ? 'your' : `${name(battle.turn)}’s`} strike</>
          )}
        </p>
        {!choosing && <DicePad dice={dice} onChange={setDice} />}
        <div className="duel">
          {(['attacker', 'defender'] as const).map((s) => (
            <Fragment key={s}>
              {s === 'defender' && (
                // Who strikes first with the weapons picked now, and by how much speed.
                <div className={`duel-speed ${edge.first}${choosing ? ' choosing' : ''}`}>
                  <span className="duel-speed-arrow">{edge.first === 'attacker' ? '◀' : '▶'}</span>
                  <strong>⚡+{edge.by}</strong>
                  <span className="small">
                    {name(edge.first)} {name(edge.first) === 'You' ? 'strike' : 'strikes'} first
                    {edge.by === 0 && ' (tie: the challenger)'}
                  </span>
                </div>
              )}
              <FighterSide
                fighter={fighterOf(s)}
                role={s === 'attacker' ? 'Challenger' : 'Challenged'}
                isMe={s === side}
                turn={battle.turn === s}
                choosing={choosing}
                forfeit={battle.forfeit === s}
                dice={dice}
                busy={busy}
                onWeapon={(key) => onAct({ action: 'weapon', side: s, weapon: key })}
                onReady={() => onAct({ action: 'ready', side: s })}
                onRoll={send}
              />
            </Fragment>
          ))}
        </div>
        <p className="muted small">
          {choosing
            ? 'Last round’s weapon is lit: tap the other to switch, then confirm. The faster weapon strikes first; ties go to the challenger.'
            : 'Roll two real dice and tap what they show; either phone can tap in either roll. Round 1 is fought with the primary weapons; after each round, both pick again.'}
        </p>
      </>
    );
  }

  return (
    <div className="battle-screen">
      <FightCamera fighting={battle.status !== 'ended'} />
      {error && <p className="error">{error}</p>}
      <div className="battle-body">{body}</div>
      <BattleLog log={battle.log} name={name} />
    </div>
  );
}

/** Picks an opponent and sends the challenge. */
export function ChallengeCard({
  tributes,
  busy,
  onChallenge,
}: {
  tributes: { id: number; name: string }[];
  busy: boolean;
  onChallenge: (tributeId: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  if (!open) {
    return (
      <button className="primary big fight-button" onClick={() => setOpen(true)}>
        ⚔ Fight a tribute
      </button>
    );
  }
  return (
    <section className="card">
      <h3>⚔ Who do you fight?</h3>
      <div className="stack">
        {tributes.map((t) => (
          <label key={t.id} className="row">
            <input
              type="radio"
              name="opponent"
              checked={target === t.id}
              onChange={() => setTarget(t.id)}
            />
            {t.name}
          </label>
        ))}
      </div>
      <div className="row">
        <button
          className="danger"
          disabled={busy || target === null}
          onClick={() => target !== null && onChallenge(target)}
        >
          Challenge
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </section>
  );
}
