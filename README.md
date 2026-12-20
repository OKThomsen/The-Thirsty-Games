# The Thirsty Games

A Hunger Games–inspired pub crawl game for Odense. Players carry their phones; the gamemaster
designs arenas (zone, cornucopia, bars), runs the game and shows it on a flatscreen at `/live`.

## Run it locally (Docker)

```sh
cp .env.example .env          # first time only
docker compose up -d --build
```

Open <http://localhost:8100>.

Create your gamemaster login (asks for a password):

```sh
docker compose exec app node apps/server/dist/cli/gm.js create <username>
```

Players sign up at `/signup`; approve them under **Players** on `/gm`.

Dummy data for trying things out (players, a demo arena and a running demo game; the dummy
password is in `apps/server/src/cli/seed.ts`):

```sh
docker compose exec app node apps/server/dist/cli/seed.js          # add
docker compose exec app node apps/server/dist/cli/seed.js new-game Oskar   # fresh demo game, with real players too
docker compose exec app node apps/server/dist/cli/seed.js remove   # take it out again
```

| Page | Who | What |
|---|---|---|
| `/` | players | Their game: map, own position, HP, gear |
| `/gm` | gamemaster | Games, arenas, player approval |
| `/gm/arenas/new` | gamemaster | Arena editor: zone, cornucopia, bar pins |
| `/live` | gamemaster (flatscreen) | Map and every tribute's HP and gear |

## Develop without rebuilding the image

```sh
npm install
docker compose up -d db       # Postgres on localhost:5433
npm run dev:server            # API on :3000
npm run dev:web               # Vite on :5173, proxies /api
```

## Phones and GPS

Browsers only share GPS on HTTPS (or `localhost`), so phones on your Wi-Fi opening
`http://<your-pc>:8100` won't get a location. Testing with friends' phones needs the hosted
HTTPS version (`docker-compose.prod.yml`, behind the shared Caddy).

## Test tools (local only)

With `TEST_TOOLS=true` (the default in `docker-compose.yml`, forced off in
`docker-compose.prod.yml`):

- Players get a **🧪 Test location** switch: their real GPS is ignored and clicking the map puts
  them there (re-sent every 30 s so it stays fresh).
- On a game page the gamemaster can tick **🧪 Move tributes** and drag any tribute's marker;
  tributes without a position wait at the cornucopia.
