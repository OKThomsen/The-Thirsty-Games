function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}

export const config = {
  databaseUrl: required('DATABASE_URL'),
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  /** Built frontend to serve. Unset in development, where Vite serves the frontend. */
  webDist: process.env.WEB_DIST,
  /** Only send the session cookie over HTTPS. Must be true once the app is hosted. */
  secureCookies: process.env.COOKIE_SECURE === 'true',
  /** The reverse proxy's addresses. Unset when nothing is in front. */
  trustProxy: process.env.TRUST_PROXY || undefined,
  /**
   * Test tools: players set their position by clicking the map, gamemasters drag tributes. For
   * trying the game at home; off when hosted.
   */
  testTools: process.env.TEST_TOOLS === 'true',
};
