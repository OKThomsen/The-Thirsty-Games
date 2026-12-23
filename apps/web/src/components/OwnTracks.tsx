import { ownTracksLink } from '@thirsty/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { encode } from 'uqr';
import { api } from '../api';
import { timeAgo } from '../format';

interface Tracking {
  setUp: boolean;
  /** When the app last sent something. */
  lastAt: string | null;
}

/** It sends at least every 30 seconds; this long without is worth a look. */
const QUIET_MS = 3 * 60_000;

export const trackingKey = ['me', 'tracking'];

export function useTracking() {
  const { data } = useQuery({
    queryKey: trackingKey,
    queryFn: () => api<Tracking>('/me/tracking'),
    refetchInterval: 10_000,
  });
  const working = !!data?.lastAt && Date.now() - Date.parse(data.lastAt) < QUIET_MS;
  return data && { ...data, working };
}

const url = () => `${window.location.origin}/api/owntracks`;

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { size, data } = encode(text, { border: 2 });
    const path = data
      .flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')))
      .join('');
    return { size, path };
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" shapeRendering="crispEdges" />
    </svg>
  );
}

function Status({ tracking }: { tracking: Tracking & { working: boolean } }) {
  if (tracking.working)
    return <p className="notice no-margin">✓ Receiving from OwnTracks. You can lock your phone.</p>;
  if (tracking.lastAt)
    return (
      <p className="warning hazard no-margin">
        OwnTracks last sent something {timeAgo(tracking.lastAt)}. Open the app and check that it’s
        in Move mode, with location set to Always.
      </p>
    );
  if (tracking.setUp)
    return <p className="muted small no-margin">Waiting for the first message from OwnTracks…</p>;
  return null;
}

/** Setting up the OwnTracks app on the player's phone, step by step. */
export function OwnTracksSetup() {
  const queryClient = useQueryClient();
  const tracking = useTracking();
  const [again, setAgain] = useState(false);
  const make = useMutation({
    mutationFn: () => api<{ username: string; key: string }>('/me/tracking', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: trackingKey }),
  });
  if (!tracking) return <p className="muted">Loading…</p>;
  const made = make.data;
  const settings = made && { url: url(), username: made.username, password: made.key };
  const link = settings && ownTracksLink(settings);
  if (tracking.setUp && !made && !again) {
    return (
      <>
        <Status tracking={tracking} />
        <Tips />
        <button onClick={() => setAgain(true)}>Set it up again</button>
      </>
    );
  }
  return (
    <>
      <p className="no-margin">
        The free app <strong>OwnTracks</strong> keeps you on the map while your phone is locked or
        in your pocket. You only set it up once.
      </p>
      <ol className="steps">
        <li>
          Install OwnTracks:
          <span className="row">
            <a
              className="button"
              href="https://apps.apple.com/app/owntracks/id692424691"
              target="_blank"
              rel="noreferrer"
            >
              iPhone
            </a>
            <a
              className="button"
              href="https://play.google.com/store/apps/details?id=org.owntracks.android"
              target="_blank"
              rel="noreferrer"
            >
              Android
            </a>
          </span>
        </li>
        <li>
          Open it, and set location access to <strong>Always</strong> (Android: “Allow all the
          time”), with <strong>Precise</strong> location on.
        </li>
        <li>
          Turn on <strong>Allow external configuration</strong> in OwnTracks:
          <br />
          <span className="muted small">
            iPhone: ⓘ → Settings. Android: ☰ → Preferences → Remote Control.
          </span>
        </li>
        <li>
          {link ? (
            <>
              <a className="button primary" href={link}>
                📡 Open my settings in OwnTracks
              </a>
              <br />
              Accept the changes there.
              <details>
                <summary>This isn’t my phone</summary>
                <p className="small">Scan this with your phone’s camera. Don’t share it.</p>
                <QrCode text={link} />
              </details>
              <details>
                <summary>It doesn’t work: type it in</summary>
                <p className="small">In OwnTracks’ settings, under Connection:</p>
                <dl className="by-hand">
                  <dt>Mode</dt>
                  <dd>HTTP</dd>
                  <dt>URL</dt>
                  <dd>{settings.url}</dd>
                  <dt>Username / UserID</dt>
                  <dd>{settings.username}</dd>
                  <dt>Password</dt>
                  <dd>{settings.password}</dd>
                </dl>
                <p className="small">Then set monitoring to Move on its map.</p>
              </details>
            </>
          ) : (
            <>
              <button className="primary" disabled={make.isPending} onClick={() => make.mutate()}>
                Make my settings
              </button>
              {tracking.setUp && (
                <span className="muted small"> The settings you use now stop working.</span>
              )}
              {make.isError && <span className="error small"> Something went wrong.</span>}
            </>
          )}
        </li>
        <li>
          When it works, turn <strong>Allow external configuration</strong> off again.
        </li>
      </ol>
      {made && <Status tracking={tracking} />}
      <Tips />
    </>
  );
}

function Tips() {
  return (
    <ul className="muted small steps">
      <li>It uses a lot of battery: bring a power bank.</li>
      <li>The zone and hazards also hurt you while the phone is in your pocket.</li>
      <li>
        Between games we don’t keep where you are. Set OwnTracks to Quiet (or delete it) after the
        pub crawl to save battery.
      </li>
    </ul>
  );
}

/** Outside a game: still sending is a waste of battery. */
export function StillTracking() {
  const tracking = useTracking();
  if (!tracking?.working) return null;
  return (
    <p className="notice">
      📡 OwnTracks is still sending. You’re not in a game, so set it to Quiet to save battery.
    </p>
  );
}
