// FPL proxy for Blue Army XI's live dashboard.
// Fetches the public FPL API server-side (browsers are blocked by FPL's CORS rules),
// adds CORS headers for your site, and caches each reply for a few minutes.
// Also runs the AI coach (POST /coach): see coach() below.

import Anthropic from "@anthropic-ai/sdk";

const FPL = "https://fantasy.premierleague.com/api";
// Only these read-only endpoints are passed on. Nothing here can log in or change a team.
const ALLOWED = [
  /^\/bootstrap-static\/$/,
  /^\/fixtures\/$/,
  /^\/entry\/\d+\/$/,
  /^\/entry\/\d+\/history\/$/,
  /^\/entry\/\d+\/transfers\/$/,
  /^\/entry\/\d+\/event\/\d+\/picks\/$/,
  /^\/leagues-classic\/\d+\/standings\/$/,
  /^\/stats\/price-changes\/$/,
  /^\/event\/\d+\/live\/$/,
];
// Seconds each kind of reply is kept. Picks of past gameweeks never change.
const ttl = (path) => (/\/picks\/$/.test(path) ? 600 : /bootstrap-static|price-changes/.test(path) ? 300 : 120);

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const allowOrigin = !env.ALLOWED_ORIGIN || env.ALLOWED_ORIGIN === "*" ? "*" : origin === env.ALLOWED_ORIGIN ? origin : env.ALLOWED_ORIGIN;
    const cors = { "Access-Control-Allow-Origin": allowOrigin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Coach-Pass", "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(request.url);
    if (url.pathname === "/coach") return coach(request, env, ctx, cors, origin);
    if (request.method !== "GET") return new Response("Only GET", { status: 405, headers: cors });

    if (!url.pathname.startsWith("/api/")) return new Response("FPL proxy is running. Use /api/...", { headers: cors });
    let path = url.pathname.slice(4);
    if (!path.endsWith("/")) path += "/";
    if (!ALLOWED.some((r) => r.test(path))) return new Response("Not allowed", { status: 403, headers: cors });

    const cache = caches.default;
    const key = new Request("https://fpl-cache" + path, { method: "GET" });
    let res = await cache.match(key);
    if (!res) {
      // Try FPL twice; if it still fails, serve the last good copy (kept a day) instead of an error.
      const staleKey = new Request("https://fpl-stale" + path, { method: "GET" });
      let up = null, why = "";
      for (let i = 0; i < 2 && !(up && up.ok); i++) {
        try { up = await fetch(FPL + path, { headers: { "User-Agent": "Mozilla/5.0 (FPL dashboard proxy)", "Accept": "application/json" } }); why = "status " + up.status; }
        catch (e) { up = null; why = String(e && e.message || e); }
      }
      if (up && up.ok) {
        const body = await up.arrayBuffer();
        res = new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + ttl(path) } });
        ctx.waitUntil(Promise.all([cache.put(key, res.clone()), cache.put(staleKey, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" } }))]));
      } else {
        console.log("FPL failed", path, why, "colo", request.cf && request.cf.colo);
        res = await cache.match(staleKey);
        if (!res) return new Response(JSON.stringify({ error: "FPL answered " + why }), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
      }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    out.headers.set("Cache-Control", "no-store");
    return out;
  },
};

// ---------------------------------------------------------------------------
// AI coach: POST /coach with {messages: [{role, content}], web: true|false} and the header X-Coach-Pass.
// Secrets, set in the Cloudflare dashboard and never in this repo: ANTHROPIC_API_KEY and COACH_PASS.
// wrangler.toml: COACH_MODEL, COACH_DAILY_LIMIT, and the KV namespace COACH_KV for the daily counters.
// The answer streams back as one JSON object per line: {t:"text", d} pieces, then {t:"done", text, sources, stop}
// or {t:"error", code}.
const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });

async function coach(request, env, ctx, cors, origin) {
  // Two engines. With the secrets ANTHROPIC_API_KEY and COACH_PASS: Claude (passcode, web search).
  // Without them: Cloudflare Workers AI through the AI binding, free within the account's daily allowance, no passcode.
  const engine = env.ANTHROPIC_API_KEY && env.COACH_PASS ? "claude" : env.AI ? "free" : null;
  if (request.method === "GET") return json({ engine, pass: engine === "claude", web: engine === "claude" }, 200, cors);
  if (request.method !== "POST") return json({ error: "only_post" }, 405, cors);
  // Only the dashboard's own site may ask (browsers send Origin; other callers are refused too).
  if (env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN !== "*" && origin !== env.ALLOWED_ORIGIN) return json({ error: "origin" }, 403, cors);
  if (!engine || !env.COACH_KV) return json({ error: "not_setup" }, 503, cors);
  if (engine === "free") return freeCoach(request, env, ctx, cors);

  // Passcode, with a lock after 5 wrong tries in a day (Swedish date) so it can't be guessed.
  const day = today(), failKey = "fail:" + day, useKey = "use:" + day;
  const fails = Number(await env.COACH_KV.get(failKey)) || 0;
  if (fails >= 5) return json({ error: "locked" }, 429, cors);
  if ((await sha(request.headers.get("X-Coach-Pass") || "")) !== (await sha(env.COACH_PASS))) {
    await env.COACH_KV.put(failKey, String(fails + 1), { expirationTtl: 172800 });
    return json({ error: "bad_pass" }, 401, cors);
  }
  // Daily cap on questions, so a leaked passcode or a stuck page can't run up the API bill.
  const limit = Number(env.COACH_DAILY_LIMIT) || 40, used = Number(await env.COACH_KV.get(useKey)) || 0;
  if (used >= limit) return json({ error: "daily_limit", limit }, 429, cors);

  let body;
  try { const raw = await request.text(); if (raw.length > 400000) throw new Error("too big"); body = JSON.parse(raw); } catch { return json({ error: "bad_request" }, 400, cors); }
  const msgs = Array.isArray(body && body.messages) ? body.messages : [];
  const valid = msgs.length > 0 && msgs.length <= 13 && msgs.at(-1).role === "user"
    && msgs.every((m, i) => m && m.role === (i % 2 ? "assistant" : "user") && typeof m.content === "string" && m.content.length > 0);
  if (!valid) return json({ error: "bad_request" }, 400, cors);
  await env.COACH_KV.put(useKey, String(used + 1), { expirationTtl: 172800 });

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const { readable, writable } = new TransformStream();
  const out = writable.getWriter(), enc = new TextEncoder();
  const send = (o) => out.write(enc.encode(JSON.stringify(o) + "\n"));
  const run = async () => {
    const messages = msgs.map((m) => ({ role: m.role, content: m.content }));
    const tools = body.web === true ? [{ type: "web_search_20260318", name: "web_search", max_uses: 3 }] : null;
    const cited = new Map(), found = new Map();
    let text = "", stop = null;
    try {
      // A turn that uses web search can pause; send it back unchanged and the server carries on (at most 3 times).
      for (let turn = 0; turn < 4; turn++) {
        const stream = client.beta.messages.stream({
          model: env.COACH_MODEL || "claude-opus-5-5",
          max_tokens: 16000,
          output_config: { effort: "medium" },
          cache_control: { type: "ephemeral" },
          // If Claude declines a question, the API retries it on a fallback model inside the same call.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages,
          ...(tools ? { tools } : {}),
        });
        stream.on("text", (d) => { text += d; send({ t: "text", d }); });
        const msg = await stream.finalMessage();
        for (const b of msg.content) {
          if (b.type === "text" && Array.isArray(b.citations)) for (const c of b.citations) if (c.url) cited.set(c.url, c.title || c.url);
          if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) if (r.url) found.set(r.url, r.title || r.url);
        }
        stop = msg.stop_reason;
        if (stop !== "pause_turn") break;
        messages.push({ role: "assistant", content: msg.content });
      }
      const sources = [...cited, ...[...found].filter(([u]) => !cited.has(u))].map(([url, title]) => ({ url, title }));
      await send({ t: "done", text, stop, sources });
    } catch (e) {
      const code = e instanceof Anthropic.RateLimitError ? "rate_limited" : e instanceof Anthropic.AuthenticationError ? "bad_key"
        : e instanceof Anthropic.APIError ? "api_error" : "error";
      await send({ t: "error", code, text });
    } finally {
      await out.close();
    }
  };
  ctx.waitUntil(run());
  return new Response(readable, { headers: { ...cors, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}

const FREE_SYSTEM = "You are an expert Fantasy Premier League coach inside the manager's own dashboard. "
  + "The first message holds TEAM DATA as JSON, saved minutes ago from the official FPL API. It is the 2026/27 season: "
  + "trust the data over your memory, because clubs, promoted teams, players' clubs, prices and fixtures differ from what you may remember. "
  + "Never invent fixtures, prices, injuries, stats or news that are not in the data; if something is not there, say so and say what to check. "
  + "Read the data carefully: only players under \"squad\" are owned; \"watchlist\" players are NOT owned. Fixtures list the opponent with home in CAPITALS and away in lower case. "
  + "Budget rule: a points hit (-4) NEVER gives money and never fixes a budget gap. Money = bank + selling price of the player going out. If that is less than the new player's price, the only fixes are a cheaper target or also downgrading another player (a second transfer, which costs -4 if it is not free). Show the sums. "
  + "You have tools that see ALL players and teams, not just the dashboard: use search_players for any \"best/who should I buy\" question, get_players to compare named players on the same stats, and team_projections for fixtures. Look things up before you recommend anyone outside TEAM DATA. "
  + "Free transfers are NOT in the data: never assume a hit; write \"if you have 2 free transfers…\" or ask. "
  + "Before answering, check every player, fixture and number you mention against the data. You cannot browse the web. Follow the format asked for in the first message, use Markdown bullet points and **bold**, no tables, no LaTeX (write arrows as →).";

// Checks the free coach's conversation: user/assistant/tool turns (assistant turns may carry tool_calls), at most 40.
const readFree = async (request) => {
  let body;
  try { const raw = await request.text(); if (raw.length > 500000) return null; body = JSON.parse(raw); } catch { return null; }
  const msgs = Array.isArray(body && body.messages) ? body.messages : [];
  const str = (v) => typeof v === "string";
  const ok = msgs.length > 0 && msgs.length <= 40 && msgs[0].role === "user" && msgs.every((m) => m && (
    (m.role === "user" && str(m.content) && m.content) ||
    (m.role === "assistant" && str(m.content) && (m.content || Array.isArray(m.tool_calls))) ||
    (m.role === "tool" && str(m.content) && str(m.tool_call_id))));
  const tools = body.tools;
  if (!ok || (tools != null && (!Array.isArray(tools) || tools.length > 6 || JSON.stringify(tools).length > 20000))) return null;
  return {
    messages: msgs.map((m) => m.role === "tool" ? { role: "tool", tool_call_id: m.tool_call_id, content: m.content }
      : m.role === "assistant" && Array.isArray(m.tool_calls) ? { role: "assistant", content: m.content, tool_calls: m.tool_calls.slice(0, 6).map((c) => ({ id: String(c.id), type: "function", function: { name: String(c.function && c.function.name), arguments: String(c.function && c.function.arguments) } })) }
      : { role: m.role, content: m.content }),
    tools, newQuestion: msgs.at(-1).role === "user",
  };
};

// The free coach: Workers AI (env.AI). One model call per request: the site runs any tools it asks for (search all
// players, team projections) on its own copy of the FPL data and calls again with the results.
// Answers {t:"tools", calls:[{id, name, arguments}], content} or {t:"done", text} or {t:"error", code}.
async function freeCoach(request, env, ctx, cors) {
  const day = today(), useKey = "free:" + day;
  const limit = Number(env.COACH_FREE_LIMIT) || 25, used = Number(await env.COACH_KV.get(useKey)) || 0;
  const req = await readFree(request);
  if (!req) return json({ error: "bad_request" }, 400, cors);
  // Only a new question counts against the daily cap, not the tool rounds after it.
  if (req.newQuestion) {
    if (used >= limit) return json({ error: "daily_limit", limit }, 429, cors);
    await env.COACH_KV.put(useKey, String(used + 1), { expirationTtl: 172800 });
  }
  try {
    const r = await env.AI.run(env.COACH_FREE_MODEL || "@cf/google/gemma-4-26b-a4b-it", {
      messages: [{ role: "system", content: FREE_SYSTEM }, ...req.messages],
      ...(req.tools ? { tools: req.tools } : {}), max_tokens: 8000,
    });
    const msg = (r.choices && r.choices[0] && r.choices[0].message) || { content: r.response, tool_calls: r.tool_calls };
    const calls = (msg.tool_calls || []).map((c) => ({ id: c.id || crypto.randomUUID(), name: c.function ? c.function.name : c.name,
      arguments: c.function ? c.function.arguments : JSON.stringify(c.arguments || {}) }));
    if (calls.length) return json({ t: "tools", calls, content: msg.content || "" }, 200, cors);
    if (!msg.content) throw new Error("empty answer");
    return json({ t: "done", text: msg.content }, 200, cors);
  } catch (e) {
    const m = String((e && e.message) || e);
    console.log("free coach error", m);
    const code = /neuron|allocation|quota|4006|3036/i.test(m) ? "free_quota" : /rate|capacity|3040/i.test(m) ? "rate_limited" : "error";
    return json({ t: "error", code }, 200, cors);
  }
}
