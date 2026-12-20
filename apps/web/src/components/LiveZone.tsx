import {
  zoneAt,
  zonePhase,
  type Circle as ZoneCircle,
  type ZonePhase,
  type ZoneShrink,
} from '@thirsty/core';
import { useEffect, useState } from 'react';
import { Circle } from 'react-leaflet';

/**
 * The zone as it is right now, and the shrink's phase. Re-renders every second while a shrink is
 * announced or running, so the circle closes in smoothly and countdowns tick.
 */
export function useLiveZone(zone: ZoneCircle | undefined, shrink: ZoneShrink | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shrink) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [shrink]);
  return {
    current: zone ? zoneAt(zone, shrink ?? null, now) : undefined,
    phase: zonePhase(shrink ?? null, now),
  };
}

/** Where the zone is going: a white dashed circle. */
export function NextZone({ shrink }: { shrink: ZoneShrink | null | undefined }) {
  if (!shrink) return null;
  return (
    <Circle
      center={shrink.target.center}
      radius={shrink.target.radiusM}
      pathOptions={{ color: '#ffffff', weight: 2, dashArray: '4 8', fill: false }}
      interactive={false}
    />
  );
}

const clock = (ms: number) => {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
};

/** "Zone closes in 4:12" / "Zone closing: 2:05 left", or nothing when the zone is still. */
export function ZoneCountdown({ phase, className = '' }: { phase: ZonePhase; className?: string }) {
  if (phase.phase === 'stable') return null;
  return (
    <div className={`zone-countdown ${phase.phase} ${className}`}>
      {phase.phase === 'announced' ? (
        <>
          ⭕ Zone closes in <strong>{clock(phase.msLeft)}</strong>
        </>
      ) : (
        <>
          ⭕ Zone closing: <strong>{clock(phase.msLeft)}</strong> left
        </>
      )}
    </div>
  );
}
