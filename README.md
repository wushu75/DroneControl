# Sky Jam

A Flight Control-style air traffic game for the browser, in vanilla TypeScript and HTML Canvas. It has no runtime dependencies.

Drag from a drone to draw its route, and finish inside the pad that matches it. Each landing scores 1 point. A collision or an empty battery ends the run. Routes that touch a red no-fly zone are rejected.

Play it at https://playskyjam.com/. Every push to `main` is tested, built and published there by `.github/workflows/pages.yml`.

## Run it

```sh
npm install
npm run dev      # http://localhost:5173, rebuilt on every page load
npm run build    # type check, then write dist/index.html and dist/play.html
npm test         # needs Node 22.18 or later
```

`index.html` is the landing page and `play.html` is the game. The build also copies everything in `public/` into `dist/`. Put `dist/` at the root of any static host. Press P or Escape to pause.

## Sharing

When a run ends, the game paints a score card and offers the device's share sheet, a copied link, WhatsApp, X, or the saved image. Shared links look like `play.html?beat=12` and open the game with that score to beat. Nothing checks the number in a link, so anyone can edit it. If the site moves, change `PLAY_URL` in `src/share.ts`.

## Search and link previews

Titles, descriptions, link previews and the schema.org game data are in the `<head>` of `index.html` and `play.html`. `public/` holds the preview picture (`share.jpg`, 1200x630), the icons, the web app manifest, `robots.txt` and `sitemap.xml`. These name https://playskyjam.com in full, so change them too if the site moves.

## Home screen

Phones can install the game from `public/site.webmanifest`; it opens at `play.html` without browser bars. The game over panel offers this until the player closes the offer or installs. Chrome and other Chromium browsers on Android get an Add button, which needs about 30 seconds on the site first. Safari on iPhone and iPad has no such button, so it gets written steps. There is no offline mode.

## Daily challenge

`play.html?daily` is the daily challenge. The UTC date seeds the map and the order, type and entry point of every drone, so everyone gets the same run. Arrivals still speed up with the player's own score, as in a regular game, and positions scale to the screen.

Each device gets one attempt a day, kept in `localStorage`. The attempt is used at take-off, so reloading does not give another; clearing the browser's storage does. Shared daily links look like `play.html?daily=2026-12-30&beat=12`. Once that day is over, they open the current challenge without the old score.

Changing `dailyRandom`, the maps or how a fixed run draws its arrivals changes the challenge for that day, so players on the old and new versions would not match.

## Leaderboard

After a daily run the player can post the score under a short name, and `play.html?leaderboard` opens today's top 10. Each device has one score a day; posting again only changes the name.

The scores live in a Cloudflare Worker with a D1 database, in `worker/`. It creates its own tables. To put it online, or to publish a change to it (merging to `main` does not):

```sh
cd worker
npx wrangler@4 login      # once
npx wrangler@4 deploy
```

The first deploy creates the database and the address `scores.playskyjam.com`, so it needs the Cloudflare account that holds playskyjam.com. The address the game calls is `SCORES_URL` in `src/board.ts`.

To try it all locally, run `npx wrangler@4 dev` in `worker/` beside `npm run dev`; on `localhost` the game uses that copy.

Scores come from the browser, so a determined player can fake one. The Worker limits names to 12 plain characters, scores to 500, dates to the current day (plus an hour after midnight UTC) and each IP address to about 10 posts a minute. Real proof would need the server to replay each run. Names are not checked for offensive words; to remove a row:

```sh
npx wrangler@4 d1 execute sky-jam-scores --remote --command "DELETE FROM scores WHERE day = '2026-12-31' AND name = 'the name'"
```

## Play statistics

When a run starts on playskyjam.com, the game sends the Worker two things: the device's random ID and whether the run is `regular` or `daily`. The `plays` table keeps one row per ID, UTC day and mode with a count. It keeps no names, times, IP addresses, locations or browser details. The ID is the one the leaderboard uses, so a device that has posted a score could be matched to the name it chose.

https://scores.playskyjam.com/stats shows players per day, plays, new and returning players, and day 1 and day 7 return rates; `/stats.json` has the same as JSON. Both ask for a password: leave the user name empty or type anything. The password is the Worker's `STATS_KEY` secret, at least 12 characters, and the page stays off until it is set, in Cloudflare's dashboard or with:

```sh
npx wrangler@4 secret put STATS_KEY
```

Later deploys keep the secret. Plays can be faked like scores can; each IP address is limited to about 60 a minute. For `wrangler dev`, put `STATS_KEY=...` in `worker/.dev.vars`, which git ignores.

## Where things are

| File | What it holds |
| --- | --- |
| `src/config.ts` | All tuning: speeds, batteries, distances and the difficulty curve |
| `src/path.ts` | Smoothing a hand-drawn line and flying along it |
| `src/game.ts` | The simulation, with no DOM code |
| `src/layout.ts` | The three maps of pads and no-fly zones |
| `src/render.ts` | Canvas drawing |
| `src/daily.ts` | The daily challenge's date, seed and single attempt |
| `src/share.ts` | Challenge links and share wording |
| `src/card.ts` | The score card picture |
| `src/share-panel.ts` | Share buttons on the game over panel |
| `src/install.ts` | The add to home screen offer on the game over panel |
| `src/board.ts` | Leaderboard limits, name tidying and calls to the Worker |
| `src/board-panel.ts` | The leaderboard and name form in the game's panel |
| `src/plays.ts` | Telling the Worker that a run has started |
| `worker/index.ts` | The server: leaderboard, play counts and stats sign-in |
| `worker/plays.ts` | The play counts' table, statistics and private page |
| `src/landing.ts` | The landing page: live demo, drone panels and rule scenes |
| `src/autopilot.ts` | Flies the landing page demo |
| `src/main.ts` | Game page setup, pointer input, panels and the frame loop |

Add `#debug` to the game's address to reach the running game as `game` in the console.
