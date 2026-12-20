import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../format';
import { isVideo, MediaPreview, mediaUrl } from './Media';

export interface LiveMediaItem {
  id: number;
  type: string;
  createdAt: string;
  who: string;
  place: string;
}

/** A photo stays at least this long before a newer one takes its place. */
const PHOTO_MIN_MS = 30_000;
/** A video plays with sound this many times; after that it loops muted. */
const PLAYS_WITH_SOUND = 2;

/**
 * The big screen on /live: the newest photo or video. A newer one takes over once the current
 * photo has been up PHOTO_MIN_MS or the current video has played to the end at least once; when
 * several came in meanwhile, each gets its turn, oldest first. With nothing new, a video keeps
 * looping (sound for the first PLAYS_WITH_SOUND plays, then muted) and a photo stays.
 */
export function LiveShowcase({
  items,
  feature,
  onFeatureDone,
}: {
  items: LiveMediaItem[];
  /** A battle video the gamemaster put on: it plays over everything, once, with sound. */
  feature?: { id: number; caption: string } | null;
  onFeatureDone?: () => void;
}) {
  const [shown, setShown] = useState<{
    id: number;
    since: number;
    plays: number;
    broken?: boolean;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [soundBlocked, setSoundBlocked] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const featureVideo = useRef<HTMLVideoElement>(null);

  const current = items.find((i) => i.id === shown?.id);
  // The next to show: the oldest one newer than what's showing (items come newest first).
  const next = shown ? items.filter((i) => i.id > shown.id).at(-1) : undefined;
  const show = (item: LiveMediaItem) => setShown({ id: item.id, since: Date.now(), plays: 0 });

  // The first one, or the newest again if what was showing has been deleted.
  useEffect(() => {
    if (!current && items[0]) show(items[0]);
  }, [current, items]);

  // Photos: move on once one has been up long enough.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Move on once the current one has had its turn: a photo its time, a video one full play.
  useEffect(() => {
    if (!current || !next || !shown) return;
    const done = isVideo(current.type) ? shown.plays >= 1 : now - shown.since >= PHOTO_MIN_MS;
    if (done) show(next);
  }, [current, next, now, shown]);

  // Videos: start each one with sound when the browser allows it.
  useEffect(() => {
    const v = video.current;
    if (!v || !current || !isVideo(current.type)) return;
    v.muted = false;
    v.play().catch(() => {
      // Browsers refuse sound until someone has clicked the page: play muted meanwhile.
      setSoundBlocked(true);
      v.muted = true;
      void v.play();
    });
  }, [current?.id]);

  // A battle video on top: pause what's underneath, and pick it up again afterwards.
  useEffect(() => {
    const under = video.current;
    const v = featureVideo.current;
    if (!feature || !v) {
      if (under && current && isVideo(current.type)) void under.play().catch(() => undefined);
      return;
    }
    under?.pause();
    v.muted = false;
    v.play().catch(() => {
      setSoundBlocked(true);
      v.muted = true;
      void v.play();
    });
  }, [feature?.id]);

  const ended = () => {
    const plays = (shown?.plays ?? 0) + 1;
    setShown((s) => s && { ...s, plays });
    // Something newer: the effect above moves on to it.
    if (next) return;
    const v = video.current;
    if (!v) return;
    v.muted = soundBlocked || plays >= PLAYS_WITH_SOUND;
    v.currentTime = 0;
    void v.play();
  };

  const allowSound = () => {
    setSoundBlocked(false);
    if (feature && featureVideo.current) {
      featureVideo.current.muted = false;
      void featureVideo.current.play();
      return;
    }
    const v = video.current;
    if (v && (shown?.plays ?? 0) < PLAYS_WITH_SOUND) {
      v.muted = false;
      void v.play();
    }
  };

  const overlay = feature && (
    <div className="live-feature">
      <video
        key={feature.id}
        ref={featureVideo}
        src={`/api/battle-videos/${feature.id}`}
        playsInline
        onEnded={onFeatureDone}
        onError={onFeatureDone}
      />
      <div className="live-caption big">⚔ {feature.caption}</div>
      {soundBlocked && (
        <button className="live-sound" onClick={allowSound}>
          🔊 Click for sound
        </button>
      )}
    </div>
  );

  if (!current) {
    return (
      <section className="live-showcase empty">
        <p className="muted">Photos and videos from the bars show up here.</p>
        {overlay}
      </section>
    );
  }
  return (
    <section className="live-showcase">
      {overlay}
      {isVideo(current.type) ? (
        <video
          key={current.id}
          ref={video}
          src={mediaUrl(current.id)}
          playsInline
          onEnded={ended}
          // A format this screen can't play (e.g. HEVC from an iPhone): don't get stuck on it.
          onError={() => setShown((s) => s && { ...s, plays: 1, broken: true })}
        />
      ) : (
        <img key={current.id} src={mediaUrl(current.id)} alt="" />
      )}
      {shown?.broken && (
        <p className="live-broken muted">
          This screen can't play that video. Open it from the game page.
        </p>
      )}
      <div className="live-caption big">
        {current.who} · {current.place} · {formatClock(current.createdAt)}
      </div>
      {soundBlocked && isVideo(current.type) && (shown?.plays ?? 0) < PLAYS_WITH_SOUND && (
        <button className="live-sound" onClick={allowSound}>
          🔊 Click for sound
        </button>
      )}
    </section>
  );
}

/** The row under the map: newest on the left. */
export function LiveStrip({ items }: { items: LiveMediaItem[] }) {
  if (items.length === 0) return <div className="live-strip empty" />;
  return (
    <div className="live-strip">
      {items.slice(0, 12).map((i) => (
        <figure key={i.id}>
          <MediaPreview id={i.id} type={i.type} alt={`${i.who} at ${i.place}`} />
          <figcaption className="live-caption">
            {i.place} · {formatClock(i.createdAt)}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
