import { useRef, useState } from 'react';
import { api } from '../api';
import { errorText } from '../format';
import { avatarImage } from '../image';

/** A round profile picture, or the name's first letters without one. */
export function Avatar({
  name,
  avatar,
  size = 48,
}: {
  name: string;
  avatar: string | null;
  size?: number;
}) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {avatar ? <img src={avatar} alt="" /> : name.slice(0, 2).toUpperCase()}
    </span>
  );
}

/**
 * The picture with buttons to change or remove it. `path` is the API path of the picture
 * (`/me/avatar` for a player's own, `/users/:id/avatar` for the gamemaster). A new photo is cut
 * square and shrunk on the phone before it's sent.
 */
export function AvatarPicker({
  name,
  avatar,
  path,
  size = 64,
  onChanged,
}: {
  name: string;
  avatar: string | null;
  path: string;
  size?: number;
  onChanged: () => unknown;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      const failed = await work();
      if (failed) setError(failed);
      await onChanged();
    } catch {
      setError('That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const upload = (file: File) =>
    run(async () => {
      const body = await avatarImage(file);
      if (!body) return errorText.unsupported_photo ?? 'That picture format is not supported.';
      const response = await fetch(`/api${path}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body,
      });
      if (response.ok) return null;
      const code = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      return (code && errorText[code]) || 'It did not upload. Try again.';
    });

  return (
    <div className="avatar-picker">
      <Avatar name={name} avatar={avatar} size={size} />
      <div className="row">
        <button className="small" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'Saving…' : avatar ? '📷 Change picture' : '📷 Add picture'}
        </button>
        {avatar && (
          <button
            className="ghost small"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api(path, { method: 'DELETE' });
                return null;
              })
            }
          >
            Remove
          </button>
        )}
      </div>
      {error && <p className="error small">{error}</p>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void upload(file);
        }}
      />
    </div>
  );
}
