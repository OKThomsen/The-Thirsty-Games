import { useQueryClient } from '@tanstack/react-query';
import { BAR_PHOTO_TASK } from '@thirsty/core';
import { useRef, useState } from 'react';
import { errorText } from '../format';
import type { GameHotspot } from '../types';
import { LootPile } from './BarLoot';
import { ItemTile } from './Inventory';
import { MediaPreview } from './Media';

/** Photos are shrunk on the phone to this many pixels on the long side before uploading. */
const MAX_SIDE = 1600;

/** A JPEG of at most MAX_SIDE pixels; the original if the browser can't decode it. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error())), 'image/jpeg', 0.85),
    );
  } catch {
    return file;
  }
}

/**
 * At a bar or point of interest: take the photo it asks for (a drink in hand at bars), which
 * unlocks the items lying here. Nothing checks the picture.
 */
/** Sends a photo or video with upload progress (videos can be large). Resolves to an error code. */
function send(
  hotspotId: number,
  file: Blob,
  onProgress: (fraction: number) => void,
): Promise<string | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/me/photos/${hotspotId}`);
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

export function PlaceCard({
  place,
  last,
  needed,
  items,
  busy,
  onTake,
}: {
  place: GameHotspot;
  /** The player's latest photo or video here. */
  last: { id: number; type: string } | null;
  /** Whether a (new) photo must be taken before the items open. */
  needed: boolean;
  items: string[];
  busy: boolean;
  onTake: (item: string, swap?: string) => void;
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
    const failed = await send(place.id, body, setProgress);
    if (failed === 'too_large') setError('That video is too long. Keep it under a few minutes.');
    else if (failed === 'network')
      setError('It did not upload. Check your connection and try again.');
    else if (failed) setError(errorText[failed] ?? 'It did not upload. Try again.');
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
  const camera = (
    <>
      {picker(photoInput, 'image/*')}
      {picker(videoInput, 'video/*')}
      {uploading ? (
        <span className="small">Uploading… {Math.round((progress ?? 0) * 100)}%</span>
      ) : (
        <>
          <button
            className={needed ? 'primary' : 'small'}
            onClick={() => photoInput.current?.click()}
          >
            📸 {needed ? 'Take a photo' : 'Another photo'}
          </button>
          <button className={needed ? '' : 'small'} onClick={() => videoInput.current?.click()}>
            🎥 {needed ? 'Film a video' : 'Another video'}
          </button>
        </>
      )}
    </>
  );

  const poi = place.kind === 'poi';
  const icon = poi ? '📸' : '🍺';
  const className = poi ? 'at-poi' : 'at-bar';

  if (needed) {
    return (
      <section className={`card ${className}`}>
        <h3>
          {icon} You are at {place.name}
        </h3>
        <p className="poi-task">{poi ? place.task : BAR_PHOTO_TASK}</p>
        {last !== null && (
          <p className="muted small">New loot has arrived since your last photo here.</p>
        )}
        {place.stock.length > 0 ? (
          <>
            <p className="muted small">A photo or a video unlocks what lies here:</p>
            <div className="tiles">
              {place.stock.map((key, i) => (
                <ItemTile key={`${key}-${i}`} itemKey={key} />
              ))}
            </div>
          </>
        ) : (
          <p className="muted small">Nothing lies here right now, but it still counts.</p>
        )}
        <div className="row">{camera}</div>
        {error && <p className="error small">{error}</p>}
      </section>
    );
  }

  return (
    <LootPile
      className={className}
      title={`${icon} You are at ${place.name}`}
      empty="Nothing left here. Wait for an airdrop."
      stock={place.stock}
      items={items}
      busy={busy}
      onTake={onTake}
    >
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
      {error && <p className="error small">{error}</p>}
    </LootPile>
  );
}
