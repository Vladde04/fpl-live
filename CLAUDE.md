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
  - `manifest.json` and `icon.png` let it be added to the iPhone Home Screen as an app.
- The AI coach tab only works inside Claude. Here it shows a note instead.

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
- Don't commit secrets. Nothing here needs a key. If an AI coach is added later, keep the Anthropic API key as a Worker secret (`wrangler secret put`), never in the site.
- Keep the design consistent with the existing page.
