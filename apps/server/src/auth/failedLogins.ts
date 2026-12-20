/** How long failed logins are remembered. */
const WINDOW_MS = 15 * 60 * 1000;
/** Failed logins for one username from one address before it has to wait. */
export const MAX_PER_NAME = 10;
/** Failed logins from one address, whatever the usernames, before it has to wait. */
export const MAX_PER_ADDRESS = 50;

interface Count {
  failures: number;
  until: number;
}

/**
 * Counts failed logins only, so everyone in the club, sharing the wifi's address, can log in on a
 * tournament night. Guessing is still slowed: 10 wrong passwords for a username from one address,
 * or 50 from one address across usernames, and that address waits until 15 minutes after its
 * first failure. Kept in memory, which is fine for one server process.
 */
export class FailedLogins {
  private counts = new Map<string, Count>();

  private current(key: string, now: number): Count | undefined {
    const count = this.counts.get(key);
    if (count && count.until <= now) {
      this.counts.delete(key);
      return undefined;
    }
    return count;
  }

  /** Whether this address has to wait before trying this username again. */
  blocked(address: string, username: string, now = Date.now()): boolean {
    const byName = this.current(nameKey(address, username), now);
    const byAddress = this.current(address, now);
    return (byName?.failures ?? 0) >= MAX_PER_NAME || (byAddress?.failures ?? 0) >= MAX_PER_ADDRESS;
  }

  /** Records a wrong username or password. */
  failed(address: string, username: string, now = Date.now()): void {
    for (const key of [nameKey(address, username), address]) {
      const count = this.current(key, now);
      if (count) count.failures += 1;
      else this.counts.set(key, { failures: 1, until: now + WINDOW_MS });
    }
  }
}

const nameKey = (address: string, username: string) =>
  `${address}\n${username.trim().toLowerCase()}`;
