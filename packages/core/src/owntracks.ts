/**
 * OwnTracks: a free app that keeps sending a phone's position while it's locked. It POSTs JSON
 * messages to our server (https://owntracks.org/booklet/tech/json/).
 */

/** A position from OwnTracks, checked and in our own terms. */
export interface OwnTracksFix {
  lat: number;
  lng: number;
  accuracyM: number | null;
  /** Percent. */
  battery: number | null;
  /** When the phone was there (ms). */
  at: number;
}

/** Older than this says nothing about the game being played. */
const MAX_AGE_MS = 24 * 60 * 60_000;

const number = (x: unknown, min: number, max: number) =>
  typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : null;

/** Reads a message from the app. Null for everything that isn't a usable position. */
export function readOwnTracks(message: unknown, now: number): OwnTracksFix | null {
  if (typeof message !== 'object' || message === null) return null;
  const m = message as Record<string, unknown>;
  if (m._type !== 'location') return null;
  const lat = number(m.lat, -90, 90);
  const lng = number(m.lon, -180, 180);
  const tst = number(m.tst, 0, Number.MAX_SAFE_INTEGER / 1000);
  if (lat === null || lng === null || tst === null) return null;
  // An iPhone lying still keeps sending its last fix, on a timer ("t"): it's still there then.
  const made = m.t === 't' ? number(m.created_at, 0, Number.MAX_SAFE_INTEGER / 1000) : null;
  // A phone whose clock is ahead can't have been somewhere in the future.
  const at = Math.min(now, Math.max(tst, made ?? 0) * 1000);
  if (now - at > MAX_AGE_MS) return null;
  return {
    lat,
    lng,
    accuracyM: number(m.acc, 0, 1e7),
    battery: number(m.batt, 0, 100),
    at,
  };
}

/** What a phone's OwnTracks needs to reach us. */
export interface OwnTracksSettings {
  url: string;
  username: string;
  password: string;
}

/** The app's settings for a pub crawl, as its configuration file. */
export function ownTracksConfig({ url, username, password }: OwnTracksSettings) {
  return {
    _type: 'configuration',
    // HTTP. First: the apps apply the rest to this mode.
    mode: 3,
    url,
    auth: true,
    usePassword: true,
    username,
    password,
    deviceId: 'phone',
    tid: (username.replace(/[^a-z0-9]/gi, '') + 'xx').slice(0, 2),
    // Move: keeps going while the phone is locked.
    monitoring: 2,
    // iPhone: every 10 m, and every 30 s when standing still.
    locatorDisplacement: 10,
    locatorInterval: 30,
    // Android: every 10 s.
    moveModeLocatorInterval: 10,
    // Phone masts only, kilometres off: worse than nothing.
    ignoreInaccurateLocations: 200,
    // The server never controls the phone.
    cmd: false,
    remoteConfiguration: false,
  };
}

/** A link that opens the app and offers to use these settings. */
export function ownTracksLink(settings: OwnTracksSettings): string {
  // Base64 takes one byte per character: anything else is written as an escape.
  const json = JSON.stringify(ownTracksConfig(settings)).replace(
    /[\u0080-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  // "+" would arrive as a space.
  return `owntracks:///config?inline=${encodeURIComponent(base64(json))}`;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(ascii: string): string {
  let out = '';
  for (let i = 0; i < ascii.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => ascii.charCodeAt(i + k));
    const bits = (a! << 16) | ((b || 0) << 8) | (c || 0);
    out += ALPHABET[bits >> 18]! + ALPHABET[(bits >> 12) & 63]!;
    out += i + 1 < ascii.length ? ALPHABET[(bits >> 6) & 63]! : '=';
    out += i + 2 < ascii.length ? ALPHABET[bits & 63]! : '=';
  }
  return out;
}
