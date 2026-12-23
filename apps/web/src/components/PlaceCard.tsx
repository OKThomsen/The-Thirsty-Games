import { useQueryClient } from '@tanstack/react-query';
import { BAR_PHOTO_TASK } from '@thirsty/core';
import { useRef, useState } from 'react';
import { errorText, placeIcon } from '../format';
import { shrink } from '../image';
import type { GameHotspot } from '../types';
import { LootPile } from './BarLoot';
import { MediaPreview } from './Media';

/**
 * At a bar or point of interest: take the photo it asks for (a drink in hand at bars), which
 * unlocks the items lying here. Nothing checks the picture.
 */
/** Sends a photo or video with upload progress (videos can be large). Resolves to an error code. */
function send(
  hotspotId: number | null,
  file: Blob,
  onProgress: (fraction: number) => void,
): Promise<string | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', hotspotId === null ? '/api/me/photos' : `/api/me/photos/${hotspotId}`);
    xhr.setRequestHeader('Content-Type', file.type || 'image/jpeg');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status < 400) return resolve(null);
      try {
        resolve((JSON.parse(xhr.responseText) as { error?: string }).error ?? 'failed');
      } catch {
        resolve('failed');
      }
    };
    xhr.onerror = () => resolve('network');
    xhr.send(file);
  });
}

/**
 * 📸 photo and 🎥 video buttons that upload what the phone takes: at a place (unlocking its
 * items) or, with hotspotId null, anywhere.
 */
export function CameraButtons({
  hotspotId,
  prominent = false,
  labels = prominent ? ['Take a photo', 'Film a video'] : ['Another photo', 'Another video'],
  onDone,
}: {
  hotspotId: number | null;
  /** Big buttons: the photo is what the player came for. */
  prominent?: boolean;
  labels?: [string, string];
  /** After a successful upload. */
  onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const photoInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploading = progress !== null;

  const upload = async (file: File) => {
    setProgress(0);
    setError(null);
    // Photos are shrunk on the phone; videos go as recorded.
    const body = file.type.startsWith('video/') ? file : await shrink(file);
    const failed = await send(hotspotId, body, setProgress);
    if (failed === 'too_large') setError('That video is too long. Keep it under a few minutes.');
    else if (failed === 'network')
      setError('It did not upload. Check your connection and try again.');
    else if (failed) setError(errorText[failed] ?? 'It did not upload. Try again.');
    else onDone?.();
    await queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
    setProgress(null);
  };

  const picker = (ref: React.RefObject<HTMLInputElement | null>, accept: string) => (
    <input
      ref={ref}
      type="file"
      accept={accept}
      capture="environment"
      hidden
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) void upload(file);
        e.target.value = '';
      }}
    />
  );
  return (
    <>
      {picker(photoInput, 'image/*')}
      {picker(videoInput, 'video/*')}
      {uploading ? (
        <span className="small">Uploading… {Math.round((progress ?? 0) * 100)}%</span>
      ) : (
        <>
          <button
            className={prominent ? 'primary' : 'small'}
            onClick={() => photoInput.current?.click()}
          >
            📸 {labels[0]}
          </button>
          <button className={prominent ? '' : 'small'} onClick={() => videoInput.current?.click()}>
            🎥 {labels[1]}
          </button>
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </>
  );
}

export function PlaceCard({
  place,
  last,
  needed,
  items,
  busy,
  onTake,
}: {
  /** `hasItems`: whether anything lies here, all a player knows before the photo. */
  place: GameHotspot & { hasItems?: boolean };
  /** The player's latest photo or video here. */
  last: { id: number; type: string } | null;
  /** Whether a (new) photo must be taken before the items open. */
  needed: boolean;
  items: string[];
  busy: boolean;
  onTake: (item: string, swap?: string) => void;
}) {
  const camera = <CameraButtons hotspotId={place.id} prominent={needed} />;

  const poi = place.kind === 'poi';
  const airdrop = place.kind === 'airdrop';
  const icon = placeIcon(place.kind);
  const className = `at-${place.kind}`;
  const where = airdrop ? 'You are at the airdrop' : `You are at ${place.name}`;

  if (needed) {
    return (
      <section className={`card ${className}`}>
        <h3>
          {icon} {where}
        </h3>
        <p className="poi-task">
          {poi ? place.task : airdrop ? 'Take a photo here to open it.' : BAR_PHOTO_TASK}
        </p>
        {/* A point of interest only gives its task; a bar says whether anything lies here, not what. */}
        {!poi && (
          <p className="muted small">
            {place.hasItems
              ? last !== null
                ? 'New loot has arrived since your last photo here. A photo or a video unlocks it.'
                : 'Something lies here. A photo or a video unlocks it.'
              : airdrop
                ? 'It has already been emptied.'
                : 'Nothing lies here right now, but the photo still counts.'}
          </p>
        )}
        <div className="row">{camera}</div>
      </section>
    );
  }

  return (
    <LootPile
      className={className}
      title={`${icon} ${where}`}
      empty={
        airdrop ? 'It is empty, and disappears soon.' : 'Nothing left here. Wait for new supplies.'
      }
      stock={place.stock}
      items={items}
      busy={busy}
      onTake={onTake}
    >
      {poi && <p className="poi-task">The task here has already been completed.</p>}
      <div className="row">
        {last !== null && (
          <MediaPreview
            className="poi-thumb"
            id={last.id}
            type={last.type}
            alt={`Yours at ${place.name}`}
          />
        )}
        <span className="small">✓ Done</span>
        {camera}
      </div>
    </LootPile>
  );
}
