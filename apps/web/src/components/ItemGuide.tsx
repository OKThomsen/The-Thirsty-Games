import {
  AIRSTRIKE_DAMAGE,
  DEFAULT_WEAPON,
  FLEE_TARGET,
  ITEMS,
  lootPercentages,
  MINE_DAMAGE,
  ZONE_DAMAGE,
  ZONE_INTERVAL_MIN,
} from '@thirsty/core';
import { useEffect, useState } from 'react';
import { describeItem } from '../format';

/** How long each entry stays in the spotlight. */
const SPOTLIGHT_MS = 8000;

interface Entry {
  key: string;
  icon: string;
  name: string;
  text: string;
  /** A small line under the name: stats, or how often it turns up. */
  meta?: string;
}

const chance = lootPercentages(undefined);
const found = (key: string) => {
  const pct = chance[key];
  if (pct === undefined) return 'Only from the Gamemakers';
  return pct < 5 ? `Rare · ${pct.toFixed(0)} % of loot` : `${pct.toFixed(0)} % of loot`;
};

const GEAR = ['tracker', 'radio', 'mine', 'spycam', 'scanner'];

const SECTIONS: { title: string; entries: Entry[] }[] = [
  {
    title: 'Rare gear',
    entries: ITEMS.filter((i) => GEAR.includes(i.key)).map((i) => ({
      key: i.key,
      icon: i.icon,
      name: i.name,
      text: describeItem(i.key),
      meta: found(i.key),
    })),
  },
  {
    title: 'Healing',
    entries: ITEMS.filter((i) => i.kind === 'supply' && i.heal > 0).map((i) => ({
      key: i.key,
      icon: i.icon,
      name: i.name,
      text: `${describeItem(i.key)}. Not in the middle of a fight.`,
      meta: found(i.key),
    })),
  },
  {
    title: 'Weapons',
    entries: ITEMS.filter((i) => i.kind === 'weapon').map((i) => ({
      key: i.key,
      icon: i.icon,
      name: i.name,
      text:
        i.key === DEFAULT_WEAPON
          ? `Always with you. ${describeItem(i.key)}.`
          : `${describeItem(i.key)}. The faster weapon strikes first.`,
      meta: i.key === DEFAULT_WEAPON ? 'Everyone has them' : found(i.key),
    })),
  },
  {
    title: 'Hazards',
    entries: [
      {
        key: 'zone',
        icon: '⭕',
        name: 'The closing zone',
        text: `Stay inside the arena: outside it you lose ${ZONE_DAMAGE} HP every ${ZONE_INTERVAL_MIN} minutes. When it shrinks, the next zone shows as a white dashed circle with a countdown.`,
      },
      {
        key: 'hazard',
        icon: '☣',
        name: 'Hazard zones',
        text: 'The Gamemakers can poison any part of the city. Inside one you lose HP every few minutes until you get out.',
      },
      {
        key: 'airstrike',
        icon: '✈',
        name: 'Airstrikes',
        text: `Called in by a tribute's radio or by the Gamemakers. A warning and a countdown, then ${AIRSTRIKE_DAMAGE} damage to everyone at the place, which is flattened.`,
      },
      {
        key: 'explosion',
        icon: '💥',
        name: 'Explosions',
        text: 'The Gamemakers can blow up a bar without any warning. Everyone there gets hurt and the bar becomes a ruin.',
      },
      {
        key: 'mines',
        icon: '💣',
        name: 'Hidden mines',
        text: `Another tribute may have mined the loot at a bar: ${MINE_DAMAGE} damage to the next one who touches it. Scan first if you can.`,
      },
      {
        key: 'tributes',
        icon: '⚔',
        name: 'The other tributes',
        text: `Anyone can challenge you to a fight with real dice. Roll ${FLEE_TARGET} or more to get away instead – or lose the first strike.`,
      },
    ],
  },
];

const ALL = SECTIONS.flatMap((s) => s.entries.map((e) => ({ ...e, section: s.title })));

/**
 * What the arena holds, for the screen between games: every item with what it does and how often
 * it turns up, and the hazards. One entry at a time takes the spotlight.
 */
export function ItemGuide() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setIndex((i) => (i + 1) % ALL.length), SPOTLIGHT_MS);
    return () => clearInterval(timer);
  }, []);
  const spot = ALL[index]!;
  return (
    <main className="guide">
      <section className="guide-spotlight">
        <h1 className="title">The Thirsty Games</h1>
        <p className="guide-tagline">What awaits you in the arena</p>
        <div key={spot.key} className="guide-spot-card">
          <span className="guide-section">{spot.section}</span>
          <span className="guide-spot-icon">{spot.icon}</span>
          <h2>{spot.name}</h2>
          {spot.meta && <p className="guide-meta">{spot.meta}</p>}
          <p className="guide-spot-text">{spot.text}</p>
        </div>
      </section>
      <section className="guide-list">
        {SECTIONS.map((s) => (
          <div key={s.title} className="guide-group">
            <h3>{s.title}</h3>
            <ul>
              {s.entries.map((e) => (
                <li key={e.key} className={e.key === spot.key ? 'on' : ''}>
                  <span className="guide-icon">{e.icon}</span>
                  <span>
                    <strong>{e.name}</strong>
                    {e.meta && <span className="guide-meta"> · {e.meta}</span>}
                    <span className="guide-text">{e.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </main>
  );
}
