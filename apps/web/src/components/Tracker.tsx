import { useState } from 'react';
import type { PlaceKind } from '@thirsty/core';
import { placeIcon, timeAgo } from '../format';
import type { MyGame } from '../types';
import { Avatar } from './AvatarPicker';

type Tracked = NonNullable<MyGame['tracked']>;

/** Who the player follows with their tracker, and when they were last seen. */
export function TrackingCard({ tracked }: { tracked: Tracked }) {
  return (
    <section className="card tracking">
      <Avatar name={tracked.name} avatar={tracked.avatar} size={40} />
      <div>
        <strong>📡 Tracking {tracked.name}</strong>
        <div className="muted small">
          {tracked.position
            ? `Last seen ${timeAgo(tracked.position.seenAt)} · the 📡 marker on the map`
            : 'No position yet'}
        </div>
      </div>
    </section>
  );
}

/** Using a tracker: pick a tribute who hasn't been announced fallen. */
export function TrackerPicker({
  tributes,
  busy,
  error,
  onPick,
  onCancel,
}: {
  tributes: { id: number; name: string; fallen: boolean }[];
  busy: boolean;
  error: string | null;
  onPick: (tributeId: number) => void;
  onCancel: () => void;
}) {
  const choices = tributes.filter((t) => !t.fallen);
  const [chosen, setChosen] = useState<number | null>(null);
  return (
    <section className="card tracking-pick">
      <h3>📡 Who do you want to track?</h3>
      <p className="muted small">
        You follow them on your map until they are announced fallen. Then you can pick someone new.
      </p>
      {choices.length === 0 ? (
        <p className="muted">Nobody left to track.</p>
      ) : (
        <div className="row">
          <select
            value={chosen ?? ''}
            onChange={(e) => setChosen(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Choose a tribute…</option>
            {choices.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            className="primary"
            disabled={chosen === null || busy}
            onClick={() => chosen !== null && onPick(chosen)}
          >
            Track
          </button>
          <button className="ghost" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** Using a radio: pick the place the airstrike should hit. The gamemaster decides. */
export function RadioPicker({
  places,
  busy,
  error,
  onPick,
  onCancel,
}: {
  places: { id: number; name: string; kind: PlaceKind; ruined: boolean }[];
  busy: boolean;
  error: string | null;
  onPick: (hotspotId: number) => void;
  onCancel: () => void;
}) {
  // Bars only: the Gamemakers can strike points of interest, a radio can't.
  const choices = places.filter((p) => !p.ruined && p.kind === 'bar');
  const [chosen, setChosen] = useState<number | null>(null);
  return (
    <section className="card tracking-pick">
      <h3>📻 Where should the airstrike hit?</h3>
      <p className="muted small">
        The Gamemakers decide whether it comes, and when. The radio is used up.
      </p>
      <div className="row">
        <select
          value={chosen ?? ''}
          onChange={(e) => setChosen(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">Choose a place…</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {placeIcon(p.kind)} {p.name}
            </option>
          ))}
        </select>
        <button
          className="danger"
          disabled={chosen === null || busy}
          onClick={() => chosen !== null && onPick(chosen)}
        >
          Call it in
        </button>
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
