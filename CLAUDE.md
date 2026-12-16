# FPL live dashboard – Blue Army XI

A live Fantasy Premier League dashboard for FPL team 5591192 (Blue Army XI), owned by Vladde (Vetlanda, Sweden, Europe/Stockholm time).
It is the live version of a dashboard first built inside Claude, which only updated once a night.

## How it works
- `worker/` is a Cloudflare Worker (`fpl-proxy`). Browsers can't call fantasy.premierleague.com directly (CORS), so the Worker fetches the public FPL API, caches replies for 2–10 minutes, and adds CORS headers. It only passes read-only endpoints listed in `ALLOWED`. It never logs in to FPL.
- `site/` is a static page (GitHub Pages or Cloudflare Pages).
  - `config.js`: the Worker address (`PROXY`), team ID, watchlist and mini-leagues.
  - `live.js`: `buildLive()` fetches everything through the proxy and builds the dashboard data: overview, squad, watchlist, history, standings, rivals, fixtures, plus the plan and videos from `plan.json`.
  - `index.html`: the dashboard (Matchday dark design, Barlow font, purple #37003C, cyan #04F5FF, green #00FF85, pink #E90052). It refreshes on open, when you come back to it, every 5 minutes and with the round button top right.
  - `plan.json`: the transfer plan and video notes, edited by hand.
  - `playerdb.js`: `buildStats()` builds the full player database for the Players tab and the coach: every player's season stats, the last 6 finished gameweeks (`/event/N/live/`), a trend (Rising/Fading/Steady/Minutes falling) and team projections for the next 6 gameweeks from `teamModel()` in `live.js` (the same xG model as the Fixtures tab). It also defines the coach's tools (`COACH_TOOLS`: search_players, get_players, team_projections) and runs them (`runCoachTool`).
  - `manifest.json` and `icon.png` let it be added to the iPhone Home Screen as an app.
- AI coach: inside Claude it uses Claude's own `sample` feature. Elsewhere (GitHub Pages) it calls the Worker's `POST /coach`, which calls the Anthropic API with the official SDK (`@anthropic-ai/sdk`, model `COACH_MODEL` in `wrangler.toml`, default Claude Opus 5.5), streams the answer back as JSON lines, and can use web search.
  - Secrets `ANTHROPIC_API_KEY` and `COACH_PASS` live only in Cloudflare (Worker → Settings → Variables and Secrets). The site sends the passcode in the `X-Coach-Pass` header and keeps it in the browser's localStorage.
  - KV namespace `COACH_KV` holds daily counters: questions (`COACH_DAILY_LIMIT`, default 40) and wrong passcodes (locks after 5 until midnight, Swedish time). Only the `ALLOWED_ORIGIN` site may call `/coach`.
  - Free mode (the default): without those two secrets the Worker uses Cloudflare Workers AI through the `AI` binding (`COACH_FREE_MODEL`, default Gemma 4 26B), with no key, no passcode and no web search. The model can call the tools in `playerdb.js`: the Worker relays one model call per request (`{t:"tools", calls}` or `{t:"done", text}`), and the page runs the tools on its own data and calls again (at most 4 rounds). The Worker stays thin because the free plan allows only ~10 ms of CPU per request. Free plan: 10,000 neurons a day (about 25–30 questions with lookups), capped by `COACH_FREE_LIMIT`; only new questions count. `GET /coach` tells the site which engine runs (`{engine, pass, web}`). Adding both secrets switches the coach to Claude.
  - The Worker now has npm dependencies: run `npm install` in `worker/` before `wrangler deploy`.

## Live addresses
- Site: https://vladde04.github.io/fpl-live/ (GitHub Pages serves the `gh-pages` branch, which is `site/` split out with `git subtree split --prefix site -b gh-pages`).
- Worker: https://fpl-proxy.vladde-fpl.workers.dev (Cloudflare account 37a480ead1bcd9ddac61f6b6129a72a2).

## Price data
Price signals come from FPL's own Price Change Predictor fields in bootstrap-static: `price_change_percent`, `price_change_projections` (offset 0 = tonight, 1 = tomorrow; ±100% means a change is expected), `price_change_locked_until` and `price_change_calibrating`. Prices change at 00:00 UK time (01:00 Swedish time).

## Deploy steps (do them with Vladde, one at a time, and explain each)
1. Check that Node.js 18+ is installed. Install Wrangler with `npm install -g wrangler`, then run `wrangler login` (Vladde signs in to a free Cloudflare account in the browser).
2. `cd worker && wrangler deploy`, then note the `https://fpl-proxy.<subdomain>.workers.dev` address.
3. Test it: open `<worker>/api/entry/5591192/` in the browser. It should show JSON with "Blue Army XI".
4. Put the Worker address in `site/config.js` as `PROXY` (no trailing slash).
5. Test locally: `cd site && npx serve .` (or `python3 -m http.server`), open it, and check that rank, squad, prices and mini-leagues load with no console errors.
6. Publish the site with either of these:
   - Cloudflare Pages: `wrangler pages deploy site --project-name fpl-live`, or
   - GitHub Pages: create a repo, push `site/` as the root (or a docs folder), and enable Pages.
7. Set `ALLOWED_ORIGIN` in `worker/wrangler.toml` to the site's origin (e.g. `https://fpl-live.pages.dev`), then run `wrangler deploy` again.
8. On the iPhone: open the site in Safari → Share → Add to Home Screen.

## Rules
- Read-only toward FPL: never add endpoints that log in, make transfers or change the team.
- Don't commit secrets. The only keys are the coach's Worker secrets (`ANTHROPIC_API_KEY`, `COACH_PASS`): set them in the Cloudflare dashboard or with `wrangler secret put`, never in the site or the repo.
- Keep the design consistent with the existing page.
