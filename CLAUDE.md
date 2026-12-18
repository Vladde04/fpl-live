# FPL live dashboard – Blue Army XI

A live Fantasy Premier League dashboard for FPL team 5591192 (Blue Army XI), owned by Vladde (Vetlanda, Sweden, Europe/Stockholm time).
It is the live version of a dashboard first built inside Claude, which only updated once a night.

**Read `docs/PROJECT.md` first**: the project brief with history, decisions, current status, the open problem and the backlog.
Vladde improves the app over time: keep `docs/PROJECT.md` (Status, Ideas, Decision log) up to date when something important changes.
He writes mostly in English, sometimes Swedish: answer in the language he writes in, explain steps plainly, and say what is live vs only committed.

## How it works
- `worker/` is a Cloudflare Worker (`fpl-proxy`). Browsers can't call fantasy.premierleague.com directly (CORS), so the Worker fetches the public FPL API, caches replies for 2–10 minutes (retries once and serves the last good copy, kept a day, if FPL fails), and adds CORS headers. It only passes read-only endpoints listed in `ALLOWED`. It never logs in to FPL.
- `site/` is a static page on GitHub Pages.
  - `config.js`: the Worker address (`PROXY`), team ID, watchlist and mini-leagues.
  - `live.js`: `buildLive()` fetches everything through the proxy and builds the dashboard data: overview, squad, watchlist, history, standings, rivals, fixtures, plus the plan and videos from `plan.json`.
  - `index.html`: the dashboard (Matchday dark design, Barlow font, purple #37003C, cyan #04F5FF, green #00FF85, pink #E90052). It refreshes on open, when you come back to it, every 5 minutes and with the round button top right.
  - `plan.json`: the transfer plan and video notes, edited by hand.
  - `playerdb.js`: `buildStats()` builds the full player database for the Players tab and the coach: every player's season stats, the last 6 finished gameweeks (`/event/N/live/`), a trend (Rising/Fading/Steady/Minutes falling) and team projections for the next 6 gameweeks from `teamModel()` in `live.js` (the same xG model as the Fixtures tab). It also defines the coach's tools (`COACH_TOOLS`: search_players, get_players, team_projections) and runs them (`runCoachTool`).
  - `manifest.json` and `icon.png` let it be added to the iPhone Home Screen as an app.
- AI coach: inside Claude it uses Claude's own `sample` feature. On the site it calls the Worker's `/coach`. Two engines: the free one (default, below) and Claude: with the secrets set, the Worker calls the Anthropic API with the official SDK (`@anthropic-ai/sdk`, model `COACH_MODEL` in `wrangler.toml`, default Claude Opus 5.5), streams the answer back as JSON lines, and can use web search.
  - Secrets `ANTHROPIC_API_KEY` and `COACH_PASS` live only in Cloudflare (Worker → Settings → Variables and Secrets). The site sends the passcode in the `X-Coach-Pass` header and keeps it in the browser's localStorage.
  - KV namespace `COACH_KV` holds daily counters: questions (`COACH_DAILY_LIMIT`, default 40) and wrong passcodes (locks after 5 until midnight, Swedish time). Only the `ALLOWED_ORIGIN` site may call `/coach`.
  - Free mode (the default): without those two secrets the Worker uses Cloudflare Workers AI through the `AI` binding (`COACH_FREE_MODEL`, default Gemma 4 26B), with no key, no passcode and no web search. The model can call the tools in `playerdb.js`: the Worker relays one model call per request (`{t:"tools", calls}` or `{t:"done", text}`), and the page runs the tools on its own data and calls again (at most 4 rounds). The Worker stays thin because the free plan allows only ~10 ms of CPU per request. Free plan: 10,000 neurons a day (about 25–30 questions with lookups), capped by `COACH_FREE_LIMIT`; only new questions count. `GET /coach` tells the site which engine runs (`{engine, pass, web}`). Adding both secrets switches the coach to Claude.
  - The Worker now has npm dependencies: run `npm install` in `worker/` before `wrangler deploy`.

## Live addresses
- Site: https://vladde04.github.io/fpl-live/ (GitHub Pages serves the `gh-pages` branch, which is `site/` split out with `git subtree split --prefix site -b gh-pages`).
- Worker: https://fpl-proxy.vladde-fpl.workers.dev (Cloudflare account 37a480ead1bcd9ddac61f6b6129a72a2).

## Price data
Price signals come from FPL's own Price Change Predictor fields in bootstrap-static: `price_change_percent`, `price_change_projections` (offset 0 = tonight, 1 = tomorrow; ±100% means a change is expected), `price_change_locked_until` and `price_change_calibrating`. Prices change at 00:00 UK time (01:00 Swedish time).

## Working on it (from a Claude Code cloud session)
- **Publish the site:** commit on `main`, push, then refresh `gh-pages`:
  `git branch -D gh-pages; git subtree split --prefix site -b gh-pages && git push -f origin gh-pages`.
  GitHub Pages updates in 1–2 minutes. Scripts load with `?v=Date.now()`, so phones get new JS without a cache problem.
- **Deploy the Worker:** `cd worker && npm install && npx wrangler deploy` with
  `CLOUDFLARE_API_TOKEN=proxy-injected CLOUDFLARE_ACCOUNT_ID=37a480ead1bcd9ddac61f6b6129a72a2 WRANGLER_SEND_METRICS=false`.
  The token is a network secret on the cloud environment (host api.cloudflare.com), injected by the proxy; `wrangler login`
  does not work there. `wrangler tail` is blocked there too: read logs with the Workers observability API
  (`POST /accounts/<id>/workers/observability/telemetry/query`) or in the Cloudflare dashboard.
  Deploying the Worker affects the live site at once, so deploy Worker and site together when the protocol changes.
- **Hosts the cloud environment needs:** api.cloudflare.com, fantasy.premierleague.com, fpl-proxy.vladde-fpl.workers.dev,
  vladde04.github.io (www.youtube.com only for video titles; YouTube blocks transcripts, so Vladde pastes them).
- **Tests** (`tools/`, Chromium + Playwright are preinstalled in cloud sessions):
  - `node tools/check-site.js "question"`: serves this checkout's `site/` under the live URL, against the real Worker;
    checks the Players tab and asks the coach one question (uses one of the 25 free questions).
  - `node tools/check-blocked-db.js`: the dashboard must still load with `playerdb.js` blocked.
  - `node tools/coach-claude-unit.mjs "$PWD/worker/src/index.js"`: the Claude coach route against a fake Anthropic API (free).
  - `node tools/check-readaloud.js`: the coach's Read aloud with a fake speech engine (free).
  - `node tools/screenshots.js`: phone screenshots of the live site's tabs into `./shots/`.
  - `node tools/devproxy.js`: local server on :8790 with an FPL pass-through (no Worker needed).
- **Video notes:** add to `site/plan.json` → `videos` with `channel`, `video`, `url`, `when`, `takeaways` (newest first, renumber `order`).
- Don't spend Vladde's API money on test questions (Claude engine) without asking; the free engine's daily limit is shared with him too.

## Rules
- Read-only toward FPL: never add endpoints that log in, make transfers or change the team.
- Don't commit secrets. The only keys are the coach's Worker secrets (`ANTHROPIC_API_KEY`, `COACH_PASS`): set them in the Cloudflare dashboard or with `wrangler secret put`, never in the site or the repo.
- Keep the design consistent with the existing page.
- `tools/` and `docs/` are not published (only `site/` goes to gh-pages).
