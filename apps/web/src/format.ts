import { describeHit, itemByKey, RANDOM_ITEM, type PlaceKind } from '@thirsty/core';

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

export const itemName = (key: string) =>
  key === RANDOM_ITEM ? 'Random' : (itemByKey(key)?.name ?? key);

export const placeIcon = (kind: PlaceKind | undefined) =>
  kind === 'poi' ? '📸' : kind === 'airdrop' ? '📦' : '🍺';

export const itemIcon = (key: string) =>
  key === RANDOM_ITEM ? '🎲' : (itemByKey(key)?.icon ?? '❔');

/** Lower case without accents, and with the Danish letters as a plain keyboard writes them. */
const fold = (text: string) =>
  text
    .toLowerCase()
    .replaceAll('ø', 'o')
    .replaceAll('æ', 'ae')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim();

/** Whether a name contains what was typed in a search field ("soren" finds Søren). */
export const matchesSearch = (name: string, query: string) => fold(name).includes(fold(query));

/** One line about an item: damage, speed and hit rule for weapons, the effect for supplies. */
export function describeItem(key: string): string {
  if (key === RANDOM_ITEM) return 'A random item, rolled when a game starts';
  const item = itemByKey(key);
  if (!item) return '';
  return item.kind === 'weapon'
    ? `${item.damage} damage · speed ${item.speed} · hits on ${describeHit(item.hit)}`
    : item.description;
}

export const errorText: Record<string, string> = {
  ruined: 'That place is a ruin now.',
  not_a_bar: 'A radio can only call an airstrike on a bar.',
  photo_first: 'Take the photo first: it unlocks the items here.',
  unsupported_photo: 'That picture format is not supported. Try again with the camera.',
  busy: 'Finish what you are doing first (a battle or a trade).',
  too_far: 'You are too far away from it.',
  changed: 'The trade changed. Look again before you confirm.',
  they_cant: 'They can’t do this trade any more (missing an item or no room). Look again.',
  no_trade: 'That trade is over.',
  not_available: 'That tribute can’t fight right now.',
  trade_too_far: 'You need to be within 30 m of each other to trade (by your last GPS positions).',
  no_district: 'This game has no such district any more.',
  not_landed: 'It has not landed yet.',
  yourself: 'You can’t pick yourself.',
  not_found: 'That place is gone.',
  already_tracking: 'Your tracker is already following someone.',
  not_trackable: 'That tribute can’t be tracked (announced fallen).',
  no_battle: 'That battle is over.',
  not_your_turn: 'It’s not your turn.',
  wrong_phase: 'The battle has moved on. Try again.',
  not_carried: 'You don’t carry that weapon any more.',
  stale: 'That roll was already entered.',
  bad_dice: 'Pick both dice.',
  in_battle: 'No time for that mid-fight!',
  invalid_credentials: 'Wrong username or password.',
  too_many_attempts: 'Too many attempts. Wait a few minutes.',
  username_taken: 'That username is taken.',
  already_in_a_game: 'That player is already in another game.',
  user_not_approved: 'Approve the player first.',
  zone_not_inside: 'The new zone must be smaller, with its centre inside the current one.',
  zone_too_small: 'The zone is too small.',
  not_setup: 'The game has already started.',
  not_running: 'The game is not running.',
  no_fallen: 'Nobody has fallen since the last announcement.',
  not_at_bar: "You're not at the bar yet (by your last GPS position).",
  no_position: 'No fresh GPS position. Keep the app open a moment and try again.',
  gone: 'Someone else just took that.',
  inventory_full: 'No room for that. Swap something for it.',
  bad_swap: 'That swap doesn’t work.',
  pending_item: 'That tribute has an unclaimed gift already.',
  dead: 'Fallen tributes can’t do that.',
  not_usable: 'That item can’t be used.',
};

/** "20 December 2026". */
export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** "21:34", Danish time. */
export const formatClock = (iso: string) =>
  new Date(iso).toLocaleTimeString('da-DK', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Copenhagen',
  });

/** "3 h 12 min", "45 min". */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** "4.2 km", "350 m". */
export const formatDistance = (m: number) =>
  m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;

/** Where a photo or video was taken: "Bar X · 📍 Midtbyen", "📍 Midtbyen", or out and about. */
export const whereTaken = (place: string | null | undefined, district: string | null | undefined) =>
  [place, district && `📍 ${district}`].filter(Boolean).join(' · ') || 'Out and about';
