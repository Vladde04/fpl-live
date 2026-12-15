// FPL proxy for Blue Army XI's live dashboard.
// Fetches the public FPL API server-side (browsers are blocked by FPL's CORS rules),
// adds CORS headers for your site, and caches each reply for a few minutes.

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
    const cors = { "Access-Control-Allow-Origin": allowOrigin, "Access-Control-Allow-Methods": "GET, OPTIONS", "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "GET") return new Response("Only GET", { status: 405, headers: cors });

    const url = new URL(request.url);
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
