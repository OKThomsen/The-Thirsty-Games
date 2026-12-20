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

/** A finished game: attach the recap video shown on its public page. */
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
        <p className="muted small">No video yet.</p>
      )}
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
          <button className="primary" onClick={() => input.current?.click()}>
            {state.recap ? 'Replace video' : 'Upload video'}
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
