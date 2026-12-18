// Test-only (usage: node tools/coach-claude-unit.mjs "$PWD/worker/src/index.js"): runs the Worker's /coach route in Node against a fake Anthropic API (no real calls, no cost).
const worker = (await import(process.argv[2])).default;
const ORIGIN = 'https://vladde04.github.io';
const kv = () => { const m = new Map(); return { get: async (k) => m.get(k) ?? null, put: async (k, v) => m.set(k, v), m }; };
const envBase = { ALLOWED_ORIGIN: ORIGIN, COACH_MODEL: 'claude-opus-5-5', COACH_DAILY_LIMIT: '3' };
const ctx = { waitUntil() {} };
const sse = (events) => new Response(new ReadableStream({ start(c) { for (const e of events) c.enqueue(new TextEncoder().encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' } });
const msg = (stop, blocks) => [
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } },
  ...blocks.flatMap((b, i) => b.type === 'text'
    ? [{ type: 'content_block_start', index: i, content_block: { type: 'text', text: '', citations: b.cite ? [] : null } }, ...b.parts.map((t) => ({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: t } })), ...(b.cite ? [{ type: 'content_block_delta', index: i, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url: b.cite, title: 'Cited page', cited_text: 'x', encrypted_index: 'e' } } }] : []), { type: 'content_block_stop', index: i }]
    : [{ type: 'content_block_start', index: i, content_block: b }, { type: 'content_block_stop', index: i }]),
  { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }, { type: 'message_stop' }];
let calls = [], plan = [];
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('api.anthropic.com/v1/messages')) throw new Error('unexpected fetch ' + url);
  calls.push({ headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body) });
  const next = plan.shift();
  return typeof next === 'function' ? next() : sse(next);
};
const ask = async (env, { pass = 'secret', origin = ORIGIN, body } = {}) => {
  const r = await worker.fetch(new Request('https://w.example/coach', { method: 'POST', headers: { Origin: origin, 'X-Coach-Pass': pass, 'Content-Type': 'application/json' }, body: JSON.stringify(body || { messages: [{ role: 'user', content: 'Captain?' }], web: false }) }), env, ctx);
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('ndjson')) return { status: r.status, json: await r.json(), cors: r.headers.get('access-control-allow-origin') };
  const lines = (await r.text()).trim().split('\n').map((l) => JSON.parse(l));
  return { status: r.status, lines, cors: r.headers.get('access-control-allow-origin') };
};
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) process.exitCode = 1; };

let r = await ask({ ...envBase, COACH_KV: kv() });
check('no secrets -> not_setup 503', r.status === 503 && r.json.error === 'not_setup');
const env = { ...envBase, COACH_KV: kv(), ANTHROPIC_API_KEY: 'sk-test', COACH_PASS: 'secret' };
r = await ask(env, { origin: 'https://evil.example' });
check('other website -> 403', r.status === 403 && r.json.error === 'origin');
r = await ask(env, { body: { messages: [{ role: 'assistant', content: 'x' }] } });
check('malformed conversation -> 400', r.status === 400);

plan = [msg('end_turn', [{ type: 'text', parts: ['Captain ', 'Haaland.'] }])];
r = await ask(env);
const texts = r.lines.filter((l) => l.t === 'text').map((l) => l.d).join(''), done = r.lines.at(-1);
check('answer streams in pieces', r.lines.filter((l) => l.t === 'text').length === 2 && texts === 'Captain Haaland.');
check('done line carries full text', done.t === 'done' && done.text === 'Captain Haaland.' && done.stop === 'end_turn');
const c0 = calls.at(-1);
check('request: model, effort, caching, fallback', c0.body.model === 'claude-opus-5-5' && c0.body.output_config.effort === 'medium' && c0.body.cache_control.type === 'ephemeral' && c0.body.fallbacks === 'default' && /server-side-fallback-2026-07-01/.test(c0.headers['anthropic-beta']) && !c0.body.tools, `beta=${c0.headers['anthropic-beta']}`);
console.log('  auth headers:', Object.keys(c0.headers).filter((h) => /key|auth/i.test(h)).map((h) => h + '=' + (c0.headers[h] === 'sk-test' || c0.headers[h] === 'Bearer sk-test' ? '<the key>' : c0.headers[h])).join(', '), '| version:', c0.headers['anthropic-version']);
check('API key sent to Anthropic in a header, not the body', Object.values(c0.headers).some((v) => /sk-test/.test(v)) && !JSON.stringify(c0.body).includes('sk-test'));

// Web search that pauses once, then finishes with a citation.
plan = [
  msg('pause_turn', [{ type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'Haaland injury' } }]),
  msg('end_turn', [{ type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [{ type: 'web_search_result', url: 'https://news.example/a', title: 'News A', encrypted_content: 'x' }, { type: 'web_search_result', url: 'https://news.example/b', title: 'News B', encrypted_content: 'y' }] }, { type: 'text', parts: ['He is fit.'], cite: 'https://news.example/b' }]),
];
const before = calls.length;
r = await ask(env, { body: { messages: [{ role: 'user', content: 'Is Haaland fit?' }], web: true } });
const d2 = r.lines.at(-1);
check('web search tool sent', calls[before].body.tools?.[0]?.type === 'web_search_20260318' && calls[before].body.tools[0].max_uses === 3);
check('pause_turn resumed with paused content', calls.length - before === 2 && calls[before + 1].body.messages.at(-1).role === 'assistant' && calls[before + 1].body.messages.at(-1).content[0].type === 'server_tool_use');
check('sources: cited first, then other results', JSON.stringify(d2.sources.map((s) => s.url)) === JSON.stringify(['https://news.example/b', 'https://news.example/a']), JSON.stringify(d2.sources));

plan = [msg('end_turn', [{ type: 'text', parts: ['Third.'] }])];
r = await ask(env);
check('3rd question of the day still answered', r.lines.at(-1).t === 'done');
r = await ask(env);
check('daily limit (3) reached -> 429', r.status === 429 && r.json.error === 'daily_limit', JSON.stringify(r.json));
const env2 = { ...env, COACH_KV: kv() };
for (let i = 0; i < 5; i++) r = await ask(env2, { pass: 'wrong' + i });
check('wrong passcode -> 401', r.status === 401 && r.json.error === 'bad_pass');
r = await ask(env2);
check('locked after 5 wrong tries, even with the right code', r.status === 429 && r.json.error === 'locked');

const env3 = { ...env, COACH_KV: kv() };
plan = [() => new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '0' } }), () => new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '0' } }), () => new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '0' } })];
r = await ask(env3);
check('Anthropic 429 -> error line rate_limited', r.lines.at(-1).t === 'error' && r.lines.at(-1).code === 'rate_limited', JSON.stringify(r.lines.at(-1)));
plan = [() => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'bad key' } }), { status: 401, headers: { 'content-type': 'application/json' } })];
r = await ask(env3);
check('bad API key -> error line bad_key', r.lines.at(-1).code === 'bad_key');
check('CORS header on coach replies', r.cors === ORIGIN);
