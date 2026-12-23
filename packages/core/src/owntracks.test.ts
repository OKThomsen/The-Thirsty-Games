import { describe, expect, it } from 'vitest';
import { ownTracksConfig, ownTracksLink, readOwnTracks } from './owntracks.js';

const NOW = 1_800_000_000_000;
const s = NOW / 1000;
const message = { _type: 'location', lat: 55.4, lon: 10.39, acc: 12, batt: 80, tst: s - 20 };

describe('readOwnTracks', () => {
  it('reads a position', () => {
    expect(readOwnTracks(message, NOW)).toEqual({
      lat: 55.4,
      lng: 10.39,
      accuracyM: 12,
      battery: 80,
      at: NOW - 20_000,
    });
  });
  it('believes an iPhone lying still that it is still there', () => {
    const old = { ...message, tst: s - 900, created_at: s - 5 };
    expect(readOwnTracks({ ...old, t: 't' }, NOW)?.at).toBe(NOW - 5000);
    // Sent late for another reason: they were there then, not now.
    expect(readOwnTracks(old, NOW)?.at).toBe(NOW - 900_000);
  });
  it('never puts anyone in the future, and drops very old positions', () => {
    expect(readOwnTracks({ ...message, tst: s + 300 }, NOW)?.at).toBe(NOW);
    expect(readOwnTracks({ ...message, tst: s - 100_000 }, NOW)).toBeNull();
  });
  it('ignores everything else', () => {
    const others = [
      null,
      '',
      [],
      {},
      { _type: 'lwt', tst: s },
      { ...message, lat: 91 },
      { ...message, lon: '10' },
      { ...message, tst: undefined },
    ];
    expect(others.map((m) => readOwnTracks(m, NOW))).toEqual(others.map(() => null));
  });
});

describe('ownTracksLink', () => {
  const read = (link: string) => {
    const value = /^owntracks:\/\/\/config\?inline=([A-Za-z0-9%]+)$/.exec(link)![1]!;
    return JSON.parse(atob(decodeURIComponent(value))) as unknown;
  };
  it('carries the settings, whatever is in the name', () => {
    for (const username of ['a', 'anna', 'Søren Ærø', '🍺🍺', 'x>>>???~~~']) {
      const settings = { url: 'https://example.com/api/owntracks', username, password: 'abc' };
      expect(read(ownTracksLink(settings))).toEqual(ownTracksConfig(settings));
    }
  });
  it('gives every phone a two-letter id', () => {
    const tid = (username: string) => ownTracksConfig({ url: '', username, password: '' }).tid;
    expect([tid('anna'), tid('ø'), tid('b')]).toEqual(['an', 'xx', 'bx']);
  });
});
declare function atob(data: string): string;
