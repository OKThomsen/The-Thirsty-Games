import { inSlot } from '@thirsty/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { itemIcon, itemName } from '../format';
import type { GameState } from '../types';
import { HpBar } from './HpBar';

type Tribute = GameState['tributes'][number];

/** How long one page of tributes stays before the next slides in. */
const PAGE_MS = 10_000;
/** Space between two tribute cards, in px (matches .live-roster-page gap). */
const GAP_PX = 8;

function ItemRow({ label, items, empty }: { label: string; items: string[]; empty: string }) {
  return (
    <div className="live-gear">
      <span className="live-gear-label">{label}</span>
      <span>
        {items.length > 0 ? items.map((k) => `${itemIcon(k)} ${itemName(k)}`).join(' · ') : empty}
      </span>
    </div>
  );
}

function TributeCard({ t }: { t: Tribute }) {
  return (
    <li className={t.alive ? '' : 'dead'}>
      <div className="live-name">
        {t.alive ? t.name : `✖ ${t.name}`}{' '}
        {!t.alive && !t.deathAnnounced && <span className="tag unannounced">not announced</span>}
      </div>
      <HpBar hp={t.hp} maxHp={t.maxHp} />
      <ItemRow label="Weapons" items={inSlot(t.items, 'hands')} empty="Fists" />
      <ItemRow label="Supplies" items={inSlot(t.items, 'backpack')} empty="–" />
    </li>
  );
}

/** Splits the cards into pages that each fit in `height`, keeping the order. */
function paginate(heights: number[], height: number): number[][] {
  const pages: number[][] = [];
  let page: number[] = [];
  let used = 0;
  heights.forEach((h, i) => {
    const need = page.length === 0 ? h : used + GAP_PX + h;
    if (page.length > 0 && need > height) {
      pages.push(page);
      page = [i];
      used = h;
    } else {
      page.push(i);
      used = need;
    }
  });
  if (page.length > 0) pages.push(page);
  return pages;
}

/**
 * Every tribute's health and gear, as many as fit. When they don't all fit, the pages take
 * turns: the next one slides in from the left every few seconds.
 */
export function LiveRoster({ tributes }: { tributes: Tribute[] }) {
  const viewport = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLUListElement>(null);
  const [pages, setPages] = useState<number[][]>([tributes.map((_, i) => i)]);
  const [page, setPage] = useState({ now: 0, prev: null as number | null });

  // Measure each card off-screen at the real width, then pack them into pages.
  const contentKey = JSON.stringify(
    tributes.map((t) => [t.id, t.name, t.alive, t.deathAnnounced, t.items]),
  );
  const [size, setSize] = useState(0);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!measure.current || size === 0) return;
    const heights = [...measure.current.children].map((c) => (c as HTMLElement).offsetHeight);
    const next = paginate(heights, size);
    setPages((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }, [contentKey, size]);

  const count = pages.length;
  useEffect(() => {
    setPage((p) => (p.now < count ? p : { now: 0, prev: null }));
    if (count <= 1) return;
    const timer = setInterval(
      () => setPage((p) => ({ now: (p.now + 1) % count, prev: p.now })),
      PAGE_MS,
    );
    return () => clearInterval(timer);
  }, [count]);

  const render = (index: number, className: string) => (
    <ul
      key={`${index}-${className}`}
      className={`live-roster-page ${className}`}
      onAnimationEnd={
        className === 'leaving' ? () => setPage((p) => ({ ...p, prev: null })) : undefined
      }
    >
      {(pages[index] ?? []).map(
        (i) => tributes[i] && <TributeCard key={tributes[i].id} t={tributes[i]} />,
      )}
    </ul>
  );

  return (
    <div className="live-roster">
      <div className="live-roster-viewport" ref={viewport}>
        {page.prev !== null && page.prev < count && render(page.prev, 'leaving')}
        {render(Math.min(page.now, count - 1), page.prev !== null ? 'entering' : '')}
      </div>
      {count > 1 && (
        <div className="live-roster-dots">
          {pages.map((_, i) => (
            <span key={i} className={i === page.now ? 'on' : ''} />
          ))}
        </div>
      )}
      <ul className="live-roster-page live-roster-measure" ref={measure} aria-hidden>
        {tributes.map((t) => (
          <TributeCard key={t.id} t={t} />
        ))}
      </ul>
    </div>
  );
}
