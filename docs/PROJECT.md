# FPL Live – project brief

The full background for anyone (person or Claude) picking up this project. `CLAUDE.md` holds the working rules;
this file holds the story, the decisions, where things stand and what's next. Update it when something important changes.

## What it is
A live Fantasy Premier League dashboard for Vladde (Vladimir Infalin) and his FPL team **Blue Army XI** (team ID 5591192),
season 2026/27. It started as a dashboard built inside Claude that updated once a night; this project is the live version,
which fetches fresh FPL data every time it opens and works as an app on his iPhone (Add to Home Screen).

- Site: https://vladde04.github.io/fpl-live/
- Code: https://github.com/Vladde04/fpl-live (`main` = source, `gh-pages` = the published `site/` folder)
- Worker (data proxy + AI coach): https://fpl-proxy.vladde-fpl.workers.dev, Cloudflare account 37a480ead1bcd9ddac61f6b6129a72a2

Vladde is a project engineer and an elite bandy player in Vetlanda, Sweden (Swedish time). He writes mostly in English and
sometimes in Swedish: answer in the language he writes in. He wants to improve the app step by step over time.

## How it fits together
```
iPhone / browser ── GitHub Pages (site/: index.html, live.js, playerdb.js, config.js, plan.json)
        │
        └── fetch ──> Cloudflare Worker fpl-proxy (worker/src/index.js)
                         ├── /api/...  read-only FPL endpoints (ALLOWED list), cached 2–10 min, retried,
                         │             last good copy served for a day if FPL fails
                         └── /coach    AI coach: free Workers AI (Gemma 4) by default, or Claude if secrets are set
```
- FPL has no CORS, so the browser can't call it directly: everything goes through the Worker.
- The Worker is read-only toward FPL. It never logs in or changes the team (a hard rule).
- `ALLOWED_ORIGIN` locks the Worker's CORS and `/coach` to https://vladde04.github.io.

## The tabs
| Tab | What it shows | Data |
|---|---|---|
| Overview | Rank, points, value, bank, chips, history charts, deadline countdown | entry, history, picks |
| My squad | Pitch view (or list) with fixture/xPts/price/form/points, captain, flags, price arrows, NEW for pending transfers | picks + pending transfers |
| Price watch | FPL's own price-change predictor (tonight/tomorrow), alerts | bootstrap-static price fields |
| Fixtures | Ticker for 8 GWs, sort by team / easiest next 6 / xG / clean sheet, with our xG + CS% model | fixtures + teamModel() |
| Watchlist | Hand-picked targets from `config.js` WATCH | bootstrap-static |
| Players | Every player: search, position, max price, fit-only, 9 sorts, last-6 form, trend, next 6; team projections next 6 | playerdb.js |
| Mini-leagues | VBK LIGAN, BANDYSURR FANTASY 26/27, Vetlanda-ligan; rival ownership, threats, differentials | league standings + rivals' picks |
| Plan & videos | Transfer/chip plan and YouTube video key points (Let's Talk FPL, FPL Mate) | plan.json (edited by hand) |
| AI coach | Chat that knows the whole dashboard and can search every player | /coach |

## Data and models
- All data is FPL's free public API (Opta-based): xG, xA, xGI, xGC, defensive contributions, minutes, bonus, ICT, penalty
  and set-piece order, `ep_next` (FPL's xPts), price-change predictor fields. Fantasy Football Hub was considered and
  rejected: paid, no API, scraping is against its terms. Hub-only stats (shots, big chances, key passes) are not available.
- Team xG model (`teamModel()` in live.js): attack = players' xG per game, defence = goalkeepers' xGC per game, both shrunk
  towards the league average by 3 games; fixture xG = avg × attack/avg × opp defence/avg × 1.1 home / 0.9 away;
  clean sheet = e^(−xGA); double gameweeks add up, CS = chance of at least one.
- Last-6 form (playerdb.js): sums of the last 6 finished gameweeks from `/event/N/live/`.
  Trend = (points ratio + xGI/90 ratio for attackers or DC/90 ratio for defenders) / 2 vs the season: ≥1.2 Rising,
  ≤0.8 Fading; under half the usual minutes = Minutes falling.

## AI coach
- **Free engine (live now):** no key, no passcode. Worker → Cloudflare Workers AI, model `@cf/google/gemma-4-26b-a4b-it`.
  The model gets the dashboard data in the first message plus three tools that run in the browser on playerdb.js:
  `search_players`, `get_players`, `team_projections`. The Worker relays one model call per request and the page loops
  (max 4 tool rounds), because the Workers free plan only allows ~10 ms CPU per request.
  Limit: 25 questions a day (`COACH_FREE_LIMIT`), free allowance 10,000 neurons/day, resets 01:00 Swedish time.
  Answers take 30–80 s. No web search, so it can't see news.
  Models tested on the same real question: Gemma 4 best (correct budget maths, cheapest); gpt-oss-120b hallucinated
  numbers; Llama 4 Scout and Mistral Small weaker; GLM-5.3, DeepSeek V4.1 and Inkling need Workers Paid.
  The system prompt (`FREE_SYSTEM`) fixes the usual mistakes: watchlist ≠ owned, a −4 hit never gives money,
  free transfers aren't in the data, no LaTeX.
- **Claude engine (built, not switched on):** add Worker secrets `ANTHROPIC_API_KEY` and `COACH_PASS` in Cloudflare
  (Workers & Pages → fpl-proxy → Settings → Variables and Secrets, type Secret, then Deploy). The coach then uses
  `COACH_MODEL` (claude-opus-5-5) with web search, a passcode, a lock after 5 wrong tries and 40 questions/day.
  Rough cost 0.5–1 kr per question (1–2.5 kr with web search); Sonnet is about half. Vladde tried once and the secrets
  didn't land (none were on the Worker): check the account picker shows the account above.
  Claude mode does not use the lookup tools yet.

## Status (18 Dec 2026)
- **Read aloud (coach):** every coach answer has Read aloud (pause/resume, speed, stop) and Copy, like Claude. It uses the
  device's own voices (Web Speech API): free, offline, no Worker change. Picks the best English or Swedish voice from the
  answer's language (Premium/Enhanced first, robotic novelty voices last), cleans the text for speech (GW16 → gameweek 16,
  £7.5m → £7.5 million, TC → triple captain), reads sentence by sentence and highlights the paragraph being read.
  The Voice button under the chat picks voices and speed and can read new answers automatically. A floating player
  shows when you switch tab. Test: `node tools/check-readaloud.js` (fake speech engine).
- Everything is deployed: Worker version with retries/stale fallback/observability logs, site with Players tab.
- **Open problem:** on Vladde's device the site shows "Could not load your data (Failed to fetch)". The same site works
  from other networks (tested in Chromium from the US). The Worker's logs show **no requests at all** from his device, so
  something blocks `fpl-proxy.vladde-fpl.workers.dev` before Cloudflare: a network/DNS filter, an ad blocker or an
  in-app browser. "Failed to fetch" is Chromium wording (iPhone Safari says "Load failed"). Waiting for him to open the
  Worker address directly and say which browser/device. Fix ideas if workers.dev is blocked:
  1. Host the site on Cloudflare Pages with the proxy as a Pages Function on the same origin (connect the GitHub repo in
     the Cloudflare dashboard so Cloudflare builds it; uploads from the cloud container fail because the proxy replaces
     the upload token).
  2. A custom domain for the Worker (needs a domain in Cloudflare).
- Earlier "no data" problems that were fixed: a stale cached `config.js` (now every script loads with `?v=Date.now()`),
  and a content-blocker risk from a file named `stats.js` (renamed `playerdb.js`, loaded separately so the dashboard
  never waits for it).

## Ideas / backlog
- Read aloud with a neural cloud voice (e.g. Workers AI or ElevenLabs via the Worker) if the device voices aren't good enough.
- Solve the Failed to fetch problem (above), then confirm on the iPhone.
- Claude engine with the lookup tools (tool-use loop in the Worker or the page).
- Workers Paid ($5/month) for a stronger free-style model (GLM-5.3 / DeepSeek V4.1) and a bigger allowance.
- Players tab: tap a player for a detail card (per-gameweek chart, news); compare two players side by side.
- Projected points over the next 6 per player (team xG/CS × player share).
- Keep `plan.json` current each gameweek (plan + new video notes).
- Housekeeping: the old Cloudflare account ecb7b1… is gone; the cloud environment's extra allowed hosts and the
  Cloudflare token can be removed when not working on the project.

## Decision log
- Read aloud uses device voices (Web Speech API) instead of a cloud TTS: free, no key, no load on the free AI allowance.
- Cloudflare Pages → **GitHub Pages**: Pages uploads fail from the cloud container (the network proxy replaces the
  upload JWT). The repo was made public so Pages works on the free plan.
- Worker moved to account 37a480… / subdomain `vladde-fpl` after the first account disappeared.
- CORS locked to the GitHub Pages origin.
- Coach without setup → Workers AI instead of Claude; tools run in the browser because of the 10 ms CPU limit.
- FPL Mate added as a second video channel; video notes carry a `channel` field.

## Current FPL context (GW16, deadline Sat 19 Dec 12:00 Swedish time)
See `site/plan.json` for the live plan: Isak → Thiago, Konsa → Hill (needs the Isak sale money: Konsa £4.6m + bank £0.2m
is not enough on its own), Triple Captain Haaland v Hull, Groß → Ødegaard pencilled for GW17 (FPL Mate rates Groß a top
buy and Ødegaard only a monitor, so reconsider).
