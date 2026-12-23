import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api';
import type { GameState } from '../../types';

const TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'];

export const formatBytes = (n: number) =>
  n >= 1024 ** 3
    ? `${(n / 1024 ** 3).toFixed(1)} GB`
    : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;

/** Lets the app make the recap video, then watch it before it goes on the public page. */
function MakeRecap({ state }: { state: GameState }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = state.recapDraft;
  const act = async (method: 'POST' | 'DELETE', path = '') => {
    setBusy(true);
    setError(null);
    try {
      await api(`/games/${state.id}/recap-video${path}`, { method });
    } catch {
      setError('That did not work. Try again.');
    }
    await queryClient.invalidateQueries({ queryKey: ['game', state.id] });
    setBusy(false);
  };
  const source = `/api/games/${state.id}/recap-video`;
  const making = draft?.status === 'queued' || draft?.status === 'rendering';
  return (
    <div className="stack">
      {making ? (
        <>
          <progress value={draft.progress} max={1} />
          <span className="small">
            {draft.status === 'queued'
              ? 'Waiting for another video to finish…'
              : `Making the video… ${Math.round(draft.progress * 100)}%.`}{' '}
            You can leave this page.
          </span>
          <div className="row">
            <button className="ghost" disabled={busy} onClick={() => void act('DELETE')}>
              Stop
            </button>
          </div>
        </>
      ) : draft?.status === 'ready' ? (
        <>
          <video className="recap-video" key={draft.id} controls preload="metadata" src={source} />
          <span className="small">
            Only you see this until you publish it
            {draft.durationS !== null &&
              ` · ${Math.floor(draft.durationS / 60)}:${String(Math.round(draft.durationS % 60)).padStart(2, '0')}`}
            {draft.size !== null && ` · ${formatBytes(draft.size)}`}
          </span>
          <div className="row">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void act('POST', '/publish')}
            >
              {state.recap ? 'Replace the published video' : 'Publish it'}
            </button>
            <a className="button ghost" href={source} download={`${state.name}.mp4`}>
              Download
            </a>
            <button className="ghost" disabled={busy} onClick={() => void act('DELETE')}>
              Throw away
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted small">
            The app can make one: the tributes walking the map, their photos, the fights and the
            results, in the order it happened.
            {!state.hasTracks &&
              ' This game was played before walks were kept, so the tributes only move between their photos.'}
          </p>
          {draft?.status === 'failed' && (
            <p className="error small">Making the video failed. You can try again.</p>
          )}
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => void act('POST')}>
              🎬 Create recap video
            </button>
          </div>
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** A finished game: make or attach the recap video shown on its public page. */
export function RecapTool({ state }: { state: GameState }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['game', state.id] });

  // XMLHttpRequest rather than fetch: it reports upload progress, and these files are big.
  const upload = (file: File) => {
    const type = file.type || (file.name.toLowerCase().endsWith('.mkv') ? 'video/x-matroska' : '');
    if (!TYPES.includes(type)) {
      setError('Use an MP4, WebM, MOV or MKV video (MP4 plays everywhere).');
      return;
    }
    setError(null);
    setProgress(0);
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/games/${state.id}/recap`);
    xhr.setRequestHeader('Content-Type', type);
    xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(e.loaded / e.total);
    xhr.onload = () => {
      setProgress(null);
      if (xhr.status >= 400) {
        setError(xhr.status === 413 ? 'That video is too big (8 GB at most).' : 'Upload failed.');
      }
      void refresh();
    };
    xhr.onerror = () => {
      setProgress(null);
      setError('Upload failed. Check the connection and try again.');
    };
    xhr.send(file);
  };

  return (
    <section className="card tight stack">
      <h3>🎬 Recap video</h3>
      {state.testMode ? (
        <p className="muted small">
          Test games aren't on the front page. Turn testing mode off to publish this game's recap.
        </p>
      ) : (
        <p className="small">
          The recap is public: <Link to={`/games/${state.id}`}>/games/{state.id}</Link>
        </p>
      )}
      {state.recap ? (
        <p className="small">
          Attached: {state.recap.type.replace('video/', '').toUpperCase()},{' '}
          {formatBytes(state.recap.size)}.
        </p>
      ) : (
        <p className="muted small">No video on the page yet.</p>
      )}
      <MakeRecap state={state} />
      {progress !== null ? (
        <div className="stack">
          <progress value={progress} max={1} />
          <span className="small">
            Uploading… {Math.round(progress * 100)}%. Keep this page open.
          </span>
        </div>
      ) : (
        <div className="row">
          <input
            ref={input}
            type="file"
            accept="video/*,.mkv"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload(file);
              e.target.value = '';
            }}
          />
          <button onClick={() => input.current?.click()}>
            {state.recap ? 'Upload another' : 'Upload your own'}
          </button>
          {state.recap &&
            (confirmRemove ? (
              <>
                <button
                  className="danger"
                  onClick={() =>
                    void api(`/games/${state.id}/recap`, { method: 'DELETE' }).then(() => {
                      setConfirmRemove(false);
                      return refresh();
                    })
                  }
                >
                  Remove for good
                </button>
                <button onClick={() => setConfirmRemove(false)}>Cancel</button>
              </>
            ) : (
              <button className="ghost" onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            ))}
        </div>
      )}
      {error && <p className="error small">{error}</p>}
    </section>
  );
}
