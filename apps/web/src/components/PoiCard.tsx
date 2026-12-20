import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText } from '../format';
import type { GameHotspot } from '../types';
import { LootPile } from './BarLoot';
import { ItemTile } from './Inventory';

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
 * At a point of interest: take the photo the task asks for, which unlocks the items lying here.
 * A retake replaces the photo.
 */
export function PoiCard({
  place,
  photoId,
  items,
  busy,
  onTake,
}: {
  place: GameHotspot;
  photoId: number | null;
  items: string[];
  busy: boolean;
  onTake: (item: string, swap?: string) => void;
}) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const photo = await shrink(file);
      const response = await fetch(`/api/me/photos/${place.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': photo.type || 'image/jpeg' },
        body: photo,
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError((body.error && errorText[body.error]) || 'The photo did not upload. Try again.');
      }
      await queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
    } catch {
      setError('The photo did not upload. Check your connection and try again.');
    } finally {
      setUploading(false);
    }
  };

  const camera = (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = '';
        }}
      />
      <button
        className={photoId === null ? 'primary' : 'small'}
        disabled={uploading}
        onClick={() => input.current?.click()}
      >
        {uploading ? 'Uploading…' : photoId === null ? '📸 Take the photo' : '📸 Retake'}
      </button>
    </>
  );

  if (photoId === null) {
    return (
      <section className="card at-poi">
        <h3>📸 You are at {place.name}</h3>
        <p className="poi-task">{place.task}</p>
        {place.stock.length > 0 ? (
          <>
            <p className="muted small">Take the photo to unlock what lies here:</p>
            <div className="tiles">
              {place.stock.map((key, i) => (
                <ItemTile key={`${key}-${i}`} itemKey={key} />
              ))}
            </div>
          </>
        ) : (
          <p className="muted small">Nothing lies here right now, but the photo still counts.</p>
        )}
        <div className="row">{camera}</div>
        {error && <p className="error small">{error}</p>}
      </section>
    );
  }

  return (
    <LootPile
      className="at-poi"
      title={`📸 You are at ${place.name}`}
      empty="Nothing left here. Wait for an airdrop."
      stock={place.stock}
      items={items}
      busy={busy}
      onTake={onTake}
    >
      <div className="row">
        <img
          className="poi-thumb"
          src={`/api/photos/${photoId}`}
          alt={`Your photo at ${place.name}`}
        />
        <span className="small">✓ Photo taken</span>
        {camera}
      </div>
      {error && <p className="error small">{error}</p>}
    </LootPile>
  );
}
