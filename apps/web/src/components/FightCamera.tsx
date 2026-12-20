import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { addVideo, onPending, pump, saveChunk, setTotal } from '../fightUploads';

/** Seconds of video per chunk: small enough to lose little, big enough to upload well. */
const CHUNK_MS = 4000;
/** Filming carries on this long after the fight ends, for the reactions. */
const AFTER_END_MS = 4000;

/** The best format this phone records in: MP4 on iPhones, WebM on Android. */
function recordingType(): string {
  const types = [
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Films the fight with this phone's camera while the battle screen stays in use (dice and all).
 * The video goes to the Gamemakers in chunks as it records; see fightUploads.
 */
export function FightCamera({ fighting }: { fighting: boolean }) {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'done'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const wakeLock = useRef<WakeLockSentinel | null>(null);

  useEffect(() => onPending(setPending), []);

  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  const start = async () => {
    setError(null);
    setPhase('starting');
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: true,
      });
      stream.current = media;
      const type = recordingType();
      const { id } = await api<{ id: number }>('/me/battle/videos', {
        method: 'POST',
        body: { type: type || 'video/webm' },
      });
      await addVideo(id);
      const rec = new MediaRecorder(media, {
        ...(type ? { mimeType: type } : {}),
        videoBitsPerSecond: 2_500_000,
      });
      let index = 0;
      // Chunks are saved one after another, so the total is right when recording stops.
      let saving = Promise.resolve();
      rec.ondataavailable = (event) => {
        if (event.data.size === 0) return;
        const i = index++;
        saving = saving.then(() => saveChunk(id, i, event.data)).then(() => void pump());
      };
      rec.onstop = () => {
        saving = saving.then(() => setTotal(id, index)).then(() => void pump());
        media.getTracks().forEach((t) => t.stop());
        void wakeLock.current?.release().catch(() => undefined);
        wakeLock.current = null;
        setPhase('done');
      };
      rec.start(CHUNK_MS);
      recorder.current = rec;
      setSeconds(0);
      setPhase('recording');
      // Keep the screen on: a locked phone stops filming.
      wakeLock.current = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
    } catch (e) {
      stream.current?.getTracks().forEach((t) => t.stop());
      setPhase('idle');
      setError(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Allow the camera and microphone for this site to film.'
          : 'Filming could not start on this phone.',
      );
    }
  };

  // The live picture.
  useEffect(() => {
    if (phase === 'recording' && preview.current) preview.current.srcObject = stream.current;
  }, [phase]);

  // The timer.
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // The fight is over: stop a moment later.
  useEffect(() => {
    if (fighting || phase !== 'recording') return;
    const timer = setTimeout(stop, AFTER_END_MS);
    return () => clearTimeout(timer);
  }, [fighting, phase]);

  // Leaving the battle screen stops filming; what was filmed still uploads.
  useEffect(() => () => stop(), []);

  if (phase === 'recording') {
    return (
      <div className="fight-camera recording">
        <video ref={preview} autoPlay muted playsInline />
        <span className="rec">● REC {clock(seconds)}</span>
        <button className="small" onClick={stop}>
          ■ Stop
        </button>
      </div>
    );
  }
  return (
    <div className="fight-camera">
      {phase === 'done' ? (
        <span className="small">
          {pending > 0
            ? `🎥 Sending the video… ${pending} part${pending === 1 ? '' : 's'} left`
            : '🎥 ✓ Video sent to the Gamemakers'}
        </span>
      ) : (
        fighting && (
          <button className="small" disabled={phase === 'starting'} onClick={() => void start()}>
            🎥 Film the fight
          </button>
        )
      )}
      {phase === 'done' && fighting && (
        <button className="small ghost" onClick={() => void start()}>
          Film more
        </button>
      )}
      {error && <span className="error small">{error}</span>}
    </div>
  );
}
