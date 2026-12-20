import { useEffect, useState } from 'react';
import type { FallenEvent } from '../types';

/** Seconds each fallen tribute is shown. */
const PER_NAME_MS = 3000;
/** The opening line before the first name. */
const INTRO_MS = 2500;

/**
 * "The fallen": a full-screen announcement, as the sky in the arena. Shows each fallen tribute
 * in turn, then how many remain. `onDone` runs when it's dismissed (or ends, with autoClose).
 */
export function FallenOverlay({
  event,
  onDone,
  autoCloseMs,
}: {
  event: FallenEvent;
  onDone: () => void;
  /** Closes by itself this long after the last name (for /live, where nobody taps). */
  autoCloseMs?: number;
}) {
  const [step, setStep] = useState(0);
  const steps = event.fallen.length + 1; // each name, then the count
  useEffect(() => {
    if (step > steps) return;
    const delay = step === 0 ? INTRO_MS : PER_NAME_MS;
    const timer = setTimeout(() => setStep((s) => s + 1), delay);
    return () => clearTimeout(timer);
  }, [step, steps]);
  const finished = step >= steps;
  useEffect(() => {
    if (!finished || autoCloseMs === undefined) return;
    const timer = setTimeout(onDone, autoCloseMs);
    return () => clearTimeout(timer);
  }, [finished, autoCloseMs, onDone]);

  const current = step >= 1 && step <= event.fallen.length ? event.fallen[step - 1] : null;
  return (
    <div className="fallen" role="dialog" aria-label="The fallen">
      <div className="fallen-anthem">Panem salutes the fallen</div>
      {step === 0 && <div className="fallen-intro">Tonight's fallen tributes</div>}
      {current !== null && (
        <div key={step} className="fallen-name">
          <span className="fallen-cannon">💥</span>
          {current}
        </div>
      )}
      {finished && (
        <div className="fallen-remaining">
          <strong>{event.remaining}</strong> of {event.total} tributes remain
        </div>
      )}
      {finished && autoCloseMs === undefined && (
        <button className="primary" onClick={onDone}>
          Continue
        </button>
      )}
      {!finished && (
        <button className="ghost small fallen-skip" onClick={() => setStep(steps)}>
          Skip
        </button>
      )}
    </div>
  );
}
