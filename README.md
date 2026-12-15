# FPL live – Blue Army XI

A live version of your FPL dashboard. It fetches fresh FPL data every time you open it.

## Fastest way: let Claude Code do it

1. Unzip this folder somewhere, e.g. `Documents/fpl-live`.
2. Open a terminal in that folder and start Claude Code (`claude`).
3. Paste this:

   > Read CLAUDE.md and help me deploy this FPL live dashboard step by step: first the Cloudflare Worker, then test it, put its address in site/config.js, test the site locally, and publish the site on Cloudflare Pages. Explain each step and wait for me where I need to log in.

Claude Code will run the commands. You only sign in to Cloudflare when your browser opens.

## By hand (about 20 minutes)

1. Install Node.js (nodejs.org), then in a terminal: `npm install -g wrangler` and `wrangler login`.
2. `cd worker` → `wrangler deploy`. Copy the address it prints (`https://fpl-proxy.<name>.workers.dev`).
3. Open `<that address>/api/entry/5591192/`. You should see your team's data.
4. Paste the address into `site/config.js` as `PROXY`.
5. `cd ..` → `wrangler pages deploy site --project-name fpl-live`. Open the address it prints.
6. On your iPhone: open the address in Safari → Share → **Add to Home Screen**.

## Editing
- Transfer plan and video notes: `site/plan.json`
- Watchlist and mini-leagues: `site/config.js`

After an edit, run `wrangler pages deploy site --project-name fpl-live` again.

Cost: free on Cloudflare's free plan. FPL's data feed isn't official, so it can change or be slow around deadlines.
