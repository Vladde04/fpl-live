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
      const up = await fetch(FPL + path, { headers: { "User-Agent": "Mozilla/5.0 (FPL dashboard proxy)", "Accept": "application/json" } });
      if (!up.ok) return new Response(JSON.stringify({ error: "FPL answered " + up.status }), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
      res = new Response(await up.arrayBuffer(), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + ttl(path) } });
      ctx.waitUntil(cache.put(key, res.clone()));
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
  if (request.method !== "POST") return json({ error: "only_post" }, 405, cors);
  // Only the dashboard's own site may ask (browsers send Origin; other callers are refused too).
  if (env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN !== "*" && origin !== env.ALLOWED_ORIGIN) return json({ error: "origin" }, 403, cors);
  if (!env.ANTHROPIC_API_KEY || !env.COACH_PASS || !env.COACH_KV) return json({ error: "not_setup" }, 503, cors);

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
