import {
  describeHit,
  DEFAULT_WEAPON,
  FLEE_TARGET,
  inSlot,
  itemByKey,
  type Weapon,
} from '@thirsty/core';
import { useState } from 'react';
import { itemIcon, itemName } from '../format';
import type { BattleLogEntry, MyBattle, Side } from '../types';
import { LootPile } from './BarLoot';
import { HpBar } from './HpBar';

const clock = (iso: string) =>
  `at ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const weapon = (key: string | null) =>
  (itemByKey(key ?? DEFAULT_WEAPON) ?? itemByKey(DEFAULT_WEAPON)) as Weapon;

/** Two rows of die faces: tap what each die shows. */
export function DiceInput({
  label,
  busy,
  onSubmit,
}: {
  label: string;
  busy: boolean;
  onSubmit: (dice: [number, number]) => void;
}) {
  const [dice, setDice] = useState<[number | null, number | null]>([null, null]);
  const [a, b] = dice;
  return (
    <div className="dice-input">
      {[0, 1].map((row) => (
        <div key={row} className="dice-row">
          {FACES.map((face, i) => (
            <button
              key={i}
              className={`die ${dice[row] === i + 1 ? 'selected' : ''}`}
              aria-label={`Die ${row + 1}: ${i + 1}`}
              onClick={() => setDice(row === 0 ? [i + 1, b] : [a, i + 1])}
            >
              {face}
            </button>
          ))}
        </div>
      ))}
      <button
        className="primary"
        disabled={busy || a === null || b === null}
        onClick={() => {
          if (a !== null && b !== null) onSubmit([a, b]);
          setDice([null, null]);
        }}
      >
        {a !== null && b !== null ? `${label} (${a} + ${b} = ${a + b})` : label}
      </button>
    </div>
  );
}

export type BattleInput =
  | { action: 'accept' | 'cancel' }
  | { action: 'weapon'; weapon: string }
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
 * The player's battle, full screen: the challenge, picking weapons, tapping in rolls, fleeing,
 * and how it ended.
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
  const [fleeing, setFleeing] = useState(false);
  const { side, opponent } = battle;
  const them = opponent.name;
  const name = (s: Side) => (s === side ? 'You' : them);
  const step = battle.log.length;
  const myTurn = battle.turn === side;
  const striker = battle.turn && weapon(myTurn ? battle.myWeapon : opponent.weapon);
  const weapons = [DEFAULT_WEAPON, ...new Set(inSlot(me.items, 'hands'))];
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
          <DiceInput
            label="Try to flee"
            busy={busy}
            onSubmit={(dice) => onAct({ action: 'flee', dice, step })}
          />
        </>
      );
  } else if (battle.turn === null) {
    body = (
      <>
        <h3>Round {battle.round}: pick your weapon</h3>
        <div className="tiles">
          {weapons.map((key) => {
            const w = weapon(key);
            return (
              <button
                key={key}
                className={`tile ${battle.myWeapon === key ? 'selected' : ''}`}
                disabled={busy}
                onClick={() => onAct({ action: 'weapon', weapon: key })}
              >
                <span className="tile-icon">{w.icon}</span>
                <span className="tile-name">{w.name}</span>
                <span className="tile-stats">
                  ⚡{w.speed} · 💥{w.damage}
                </span>
              </button>
            );
          })}
        </div>
        {battle.myWeapon && (
          <p className="small muted">
            {itemIcon(battle.myWeapon)} {itemName(battle.myWeapon)}: hits on{' '}
            {describeHit(weapon(battle.myWeapon).hit)}.
          </p>
        )}
        <p className="small">
          {opponent.ready ? `${them} is ready.` : `Waiting for ${them} to pick…`}
          {battle.forfeit === side && ' You lost this round’s strike trying to flee.'}
        </p>
      </>
    );
  } else if (fleeing && myTurn) {
    body = (
      <>
        <h3>🏃 Try to flee</h3>
        <p className="small">{fleeHint}. If you fail, you lose this strike.</p>
        <DiceInput
          label="Flee"
          busy={busy}
          onSubmit={(dice) => {
            onAct({ action: 'flee', dice, step });
            setFleeing(false);
          }}
        />
        <button className="ghost" onClick={() => setFleeing(false)}>
          Back to fighting
        </button>
      </>
    );
  } else {
    body = (
      <>
        <h3>
          Round {battle.round}: {myTurn ? 'your strike!' : `${them} strikes`}
        </h3>
        <p className="small">
          {myTurn ? 'Roll two dice' : `${them} rolls`} with the {striker!.icon} {striker!.name}:
          hits on {describeHit(striker!.hit)}, {striker!.damage} damage.
          {!myTurn && ' Either phone can tap in the roll.'}
        </p>
        <DiceInput
          label={myTurn ? 'Strike' : `Enter ${them}’s roll`}
          busy={busy}
          onSubmit={(dice) => onAct({ action: 'strike', dice, step })}
        />
        {myTurn && (
          <button className="ghost" onClick={() => setFleeing(true)}>
            🏃 Try to flee instead
          </button>
        )}
      </>
    );
  }

  return (
    <div className="battle-screen">
      <div className="battle-fighters">
        <div>
          <strong>{me.name}</strong>
          <HpBar hp={me.hp} maxHp={me.maxHp} />
          {battle.myWeapon && (
            <span className="small">
              {itemIcon(battle.myWeapon)} {itemName(battle.myWeapon)}
            </span>
          )}
        </div>
        <span className="versus">VS</span>
        <div>
          <strong>{them}</strong>
          <HpBar hp={opponent.hp} maxHp={opponent.maxHp} />
          {opponent.weapon && (
            <span className="small">
              {itemIcon(opponent.weapon)} {itemName(opponent.weapon)}
            </span>
          )}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="battle-body">{body}</div>
      {battle.status !== 'ended' && (
        <p className="muted small">
          🎥 Film the fight! Uploading videos to the Gamemakers is coming soon.
        </p>
      )}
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
