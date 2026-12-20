import { itemByKey } from '@thirsty/core';

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

export const itemName = (key: string) => itemByKey(key)?.name ?? key;

export const errorText: Record<string, string> = {
  invalid_credentials: 'Wrong username or password.',
  too_many_attempts: 'Too many attempts. Wait a few minutes.',
  username_taken: 'That username is taken.',
  already_in_a_game: 'That player is already in another game.',
  user_not_approved: 'Approve the player first.',
  zone_not_inside: 'The new zone must fit inside the current one.',
  zone_too_small: 'The zone is too small.',
  not_setup: 'The game has already started.',
  not_running: 'The game is not running.',
  no_fallen: 'Nobody has fallen since the last announcement.',
  not_at_bar: "You're not at the bar yet (by your last GPS position).",
  no_position: 'No fresh GPS position. Keep the app open a moment and try again.',
  no_supplies: 'This bar has been picked clean. Wait for an airdrop.',
  already_searched: 'You already searched this bar. Wait for the next airdrop.',
  pending_item: 'Decide what to do with the weapon you found first.',
  dead: 'Fallen tributes can’t do that.',
  not_usable: 'That item can’t be used.',
};
