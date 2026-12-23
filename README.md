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
| `/live` | gamemaster (flatscreen) | Map following the zone, every tribute's HP and gear, and the photos and videos coming in. With no game running: a guide to every item and hazard |

## Develop without rebuilding the image

```sh
npm install
docker compose up -d db       # Postgres on localhost:5433
npm run dev:server            # API on :3000
npm run dev:web               # Vite on :5173, proxies /api
```

## A test copy

`sh scripts/test-env.sh` runs a second, separate copy on <http://localhost:8101> (Compose project
`thirsty-test`, its own database on 5434 and its own volumes) for trying changes without touching
your own data. The first run makes a gamemaster `test_gm` and the dummy data; the logins are in
`.test-env/credentials` (git-ignored). `sh scripts/test-env.sh down` stops it, `reset` deletes its
data, anything else is passed to `docker compose` (e.g. `logs -f app`).

## Phones and GPS

Browsers only share GPS on HTTPS (or `localhost`), so phones on your Wi-Fi opening
`http://<your-pc>:8100` won't get a location. Testing with friends' phones needs the hosted
HTTPS version at https://pubcrawl.kjaer-thomsen.dk (see Production).

### OwnTracks: tracking with a locked phone

Browsers stop sending GPS when the phone is locked, so players also install the free app
**OwnTracks** (iOS/Android). On their own page, **📡 Tracking** takes them through it: install, allow
location *Always*, turn on **Allow external configuration** in OwnTracks (off by default; without it
the app refuses the link), then a button (or QR code) fills in everything. It's per player account,
so it's done once and works for every game.

- The app sends to `/api/owntracks` with the player's own key; only its hash is stored. Making new
  settings replaces the key. **Players** on `/gm` shows when each app last sent something, and
  **Reset tracking** stops a key.
- The newest position counts, from OwnTracks or the open web page. Positions the phone saved up
  without a signal arrive late and only fill in the walk for the recap video.
- Outside a game no positions are kept. The server can't turn the app off: players do that.
- In testing mode a **Test location** (or a tribute moved by the gamemaster) holds for 2 minutes
  before OwnTracks takes over again.

## Testing mode

A game can be flagged **🧪 Testing mode** when it's created (or toggled on its page at any time),
locally and on the hosted site alike. In testing mode:

- Players get a **🧪 Test location** switch: their real GPS is ignored and clicking the map puts
  them there (re-sent every 30 s so it stays fresh).
- On a game page the gamemaster can tick **🧪 Move tributes** and drag any tribute's marker;
  tributes without a position wait at the cornucopia.
- The game is left off the public front page.

## Profile pictures

Players add a profile picture on their own page (**📷 Add picture**); it is cut square and
shrunk on the phone, and becomes their round marker on every map (initials without one). The
gamemaster can set or remove anyone's picture and rename players under **Players** on `/gm`, and
change the picture from a tribute's **✎ Edit** on a game page. Pictures are kept in the `photos`
volume (`avatars/`) and only shown to people who are logged in.

## 📻 Radio, 💣 Mine and 📹 Spycam

- **Radio** (used up): the player picks a bar (not a point of interest) to call an airstrike on. The gamemaster gets a
  banner on the game page: **✈ Confirm** (5 minutes, 8 damage, players warned, all adjustable
  under Settings…) or **Deny** (the caller hears either way).
- **✈ Airstrike** (game page tool): the gamemaster can also order one on any place. Warned
  players get the news and see the target pulse red with a countdown; the gamemaster can call it
  off before it lands. The strike zone is the place's own radius. When it lands, everyone standing there loses the damage and the place
  becomes a ruin (its items, mines and spycams gone).
- **Mine** (used up): planted at the bar or point of interest the player is standing at. The next
  tribute to take loot there or leave an item there (the planter too) loses 4 HP; the planter
  hears about it. The gamemaster and `/live` see 💣 above the place; of the players only the planter
  and whoever scanned it do, until it goes off (from anywhere, like hearing the blast).
- **Spycam** (used up): planted the same way. While another tribute's fresh position is at that
  place, the planter sees them on their map (violet ring) and in a list. The gamemaster, `/live`
  and the planter see 📹 above the place.
- **Scanner** (used up): used at the bar or point of interest the player is standing at, it tells
  them whether (and how many) mines are planted there, without setting anything off; those mines
  then show on their map too.

## Item chances and what players can see

In the arena editor, **🎲 Item chances for random loot** sets how likely each item is when a
random item is rolled, separately for bars and points of interest (a weight per item; 0 = never;
the share is shown as a percentage). A game copies them from its arena, and **🎲 Item chances** on
the game page changes them at any time, also mid-game: new places, restocks and airdrops roll with the new
chances, items already lying somewhere stay.

On the gamemaster's map and on `/live`, every place shows **📦 +N**: how many items lie there.
Players only see what a place holds (and its 📦 count) within 100 m of its edge, so they can
decide whether a drink there is worth it.

## The fallen and the 📡 Tracker

A fallen tribute's marker turns grey and stays where they fell: their phone stops sending its
position, and the server ignores it if it does.

The **📡 Tracker** is a backpack item found at bars (or given by the gamemaster). Using it, the
player picks another tribute who hasn't been announced fallen and sees them on their map (amber
ring) with when they were last seen. The tracker is kept. If the tracked tribute dies, their
marker just stops where they fell (nothing gives the death away); once the fallen are announced,
the tracker loses the signal (a private note says so) and can be used on someone new. The
gamemaster sees "📡 tracking …" on the game page.

## Photos at bars and points of interest

Arriving at a bar, a player is asked for a photo with a drink in their hand before the loot
opens (nothing checks it). They are asked again only if the place was restocked (by the gamemaster's restock tool, or
the gamemaster adding items) since their last photo there **and** they left and came back.
Tapping a place on the map shows its photo task; a point of interest's task only shows to
players standing there. Every photo is kept.

Away from any place, **📸 Share the moment** takes a photo or video anywhere (it unlocks
nothing). Every upload is tagged with the district the player was in.

## Districts

In the arena editor, **✂️ Cut districts** draws lines across the zone: click points from the edge,
across, to the edge on the other side or to another cut, then **Finish cut**. Clicks near the
edge or a cut snap onto it, so a cut can start and end on another cut to make a district inside
it, or run along one before branching off. **🏷️ Name
districts** puts a name inside a part (Midtbyen, Eventyrhaven…); the part a name sits in takes it,
so drag a name to move its text away from places. Parts without a name stay grey. Games copy
the districts with the zone they start with; all maps show them, the player sees which one they
are in, and photos, videos and filmed fights are tagged with it (by the last known position).

The map is Esri's Dark Gray Canvas: streets, buildings, parks and water, with no shops, cafés or
other businesses (only a few street and park names in small print), so the arena's own bars,
points of interest and districts stand out.

## Places during a game

On a game page, **🍺 Bars and points of interest** lets the gamemaster add places on the map (3
random items each; players hear about new ones while the game runs), click one on the map to
rename it, change its task, radius or items, or delete it (with the photos taken there). To flatten
a place, order an **✈ airstrike** (delay 0 lands at once): everyone standing there loses HP, its
items are destroyed and it becomes "Ruin of …", a place that no longer holds anything. Deaths stay
secret until the fallen are announced.

## Airdrops

**📦 Airdrop** on the game page: click the map where it should land, set the minutes until then and
how many random items it holds. Everyone sees the spot with a countdown at once. After it lands, a
photo or video taken within 6 m (plus up to 10 m for inaccurate GPS) opens it for that player.
Two minutes after the last item is taken it disappears from the map; its photos are kept. It can be
called off before it lands. Items roll with the chances for points of interest.

**🔄 Restock bars** adds random items at the bars instead.

## Hazards

**☣ Hazards** on the game page fill a circle or a whole district and take HP from everyone inside at
a steady pace. Set the minutes of warning before it starts, and under **Lasts (min)** how long it
stays; everyone sees both countdowns. Without a duration it stays until the gamemaster clears it.

## Crowded maps

When tributes stand so close that their circles would overlap (on the player, gamemaster and
`/live` maps), each becomes a small dot at its real spot and their pictures sit in a box above,
with a thin line from each picture down to its dot. Zooming in splits them apart again.

## Battles and the primary weapon

Outside a fight, a player taps a weapon (or fists) in their inventory and **★ Make primary**. Every
battle starts with both primary weapons (else the first carried weapon), and round 1 is fought
with them. After each round both pick a weapon for the next one and **✓ Confirm** (either phone
can do both sides; any change means both confirm again). The faster weapon strikes first, the
challenger on a tie; the middle of the screen shows who and by how much (⚡+N) while they choose.
Switching to a faster weapon after striking last means two strikes in a row.

## Filming fights

In a battle, **🎥 Film the fight** films with the phone's camera while the battle screen stays in
use (one phone can film and tap in the dice). The video goes up in chunks of a few seconds while
recording; chunks are kept on the phone until the server has them, so a dropped connection or a
reload loses nothing. Filming stops a few seconds after the fight ends. The server joins the
chunks and converts them to MP4 with ffmpeg (in the Docker image). The gamemaster gets a banner
on the game page when a video is ready, can watch it there, and **📺 Play on /live** plays it
over everything on /live, once, with sound. Keep the screen on: a locked phone stops filming.

## Photos and videos on /live

Players can send a photo or a video (up to 500 MB, no transcoding: MP4/H.264 plays everywhere,
an iPhone HEVC video may not play in every browser) wherever a photo is asked for. `/live` shows
the newest one large on the right: a photo stays at least 30 s and a video plays at least once
before a newer one takes over (several new ones each get their turn, oldest first). With nothing
new, a video keeps looping, with sound for the first two plays and muted after. Browsers only
allow sound after someone has clicked the page, so click "🔊 Click for sound" once. The latest
uploads run along the bottom, newest on the left. The map zooms smoothly with the zone.

## Points of interest

Besides bars, an arena can have **📸 points of interest** (the arena editor's second tool). Each
has a photo task ("A selfie with the statue") and preset loot like a bar. A player standing there
takes the photo with their phone camera (shrunk on the phone, then uploaded); that unlocks the
items lying there. The gamemaster sees
every photo on the game page; once a game is over they appear in its public recap. Photos are
kept in the `photos` Docker volume (`PHOTOS_DIR`).

## Front page and recaps

`/` (for anyone not logged in as a player) and `/games` show the past games, the game being
played now (only how many remain) and the arenas, without logging in. A finished game's page,
`/games/<id>`, has the winner, awards, a table of stats per tribute, the story of the game
(kills, escapes, sponsors, airdrops, zone and hazards) and a **recap video**: the gamemaster
uploads it on the game's page once the game is over (MP4 plays everywhere; up to 8 GB).
Videos and photos are kept in the `recaps` and `photos` Docker volumes; they are **not** in the
nightly
database backups, so keep your own copy.

### A recap video made by the app

On a finished game, the gamemaster presses **🎬 Create recap video**. The server makes an MP4
(1080p) that tells the game in the order it happened: the tributes walking the map with
the time and how many are alive, photos and videos where they were taken, each fight blow by blow,
the zone, hazards, airdrops and airstrikes landing, sponsors, who used a mine, spycam, scanner,
tracker or radio, and at the end the winner, the standings and the awards. It takes some minutes, in
the background; the page shows how far it is.

Videos play with their sound: up to 20 seconds of each (less when there are many). A filmed fight
gets up to 28 seconds; of a longer film that's mostly the start and the end.

Only the gamemaster sees the result until they press **Publish it** (which replaces the video on
the public page, if there is one). It can be downloaded or thrown away too.

For this, the server keeps where the tributes walked while a game is running (deleted with the
game, and included in the database backups). Games played before that show them moving between their
photos only, and some of what landed or was used is missing or only roughly placed. The map's background is fetched from Esri while the video is made.

## Production (pubcrawl.kjaer-thomsen.dk)

**Branches:** `main` is where work happens; `production` is what the server runs. Merge `main`
into `production` to deploy: `git merge --ff-only origin/main` on `production`.

The game runs on the same server as the portfolio site and the pool tournament platform, from a
clone of this repo in `~/Projects/The-Thirsty-Games`. HTTPS comes from the server's **shared
Caddy** (`~/Projects/caddy`, documented in the portfolio repo's DOCUMENTATION.md, "Production"):
the only container with published ports, it gets the Let's Encrypt certificate by itself and
proxies each domain to an app on the external Docker network `web`.

`docker-compose.prod.yml` goes on top of `docker-compose.yml` and adds:

- The app on `web` under the alias **`thirsty-app`** (every project's service is called `app`).
  It also stays on this project's own network with Postgres and the backups. No ports published.
- `COOKIE_SECURE=true`, `TRUST_PROXY=uniquelocal` (Caddy reaches the app over a private
  network), and `TEST_TOOLS=false`.
- A **backup** container: `pg_dump` at start and every night at 04:00 Danish time into
  `backups/` (git-ignored): `daily/` kept 14 days, `monthly/` keeps the last dump of each month for
  12 months (`BACKUP_HOUR`, `BACKUP_KEEP_DAYS`, `BACKUP_KEEP_MONTHS`, `BACKUP_DIR` in `.env`).
  `scripts/restore.sh backups/daily/<file>.dump` puts one back (it asks first).

**First setup** on the server:

1. DNS: an A record for `pubcrawl.kjaer-thomsen.dk` pointing at the server's public IP (the same
   one as `turneringsportal` and `oskar`).
2. Clone and start the app (the `web` network already exists for the other sites):

   ```sh
   cd ~/Projects
   git clone -b production https://github.com/OKThomsen/The-Thirsty-Games.git
   cd The-Thirsty-Games
   cat > .env <<ENV
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
   POSTGRES_PASSWORD=$(openssl rand -hex 24)
   ENV
   docker compose up -d --build
   docker compose exec app node apps/server/dist/cli/gm.js create <username>
   ```

3. Add the site to `~/Projects/caddy/Caddyfile`:

   ```
   pubcrawl.kjaer-thomsen.dk {
   	reverse_proxy thirsty-app:3000
   }
   ```

   then reload Caddy (the other sites stay up):
   `cd ~/Projects/caddy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`,
   and watch `docker compose logs -f caddy` until the certificate is issued.

Caddy passes WebSockets (`/api/ws`) through by itself. Don't run `seed.ts` in production: it
creates dummy players.

**Updating:** `git pull && docker compose up -d --build`. The server migrates the database on
start. Logs: `docker compose logs -f app` (or `backup`).
