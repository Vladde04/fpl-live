// Test-only (usage: node tools/coach-claude-site.mjs "$PWD/worker/src/index.js"): the real site in Chromium, its /coach calls answered by the real Worker code with a fake Anthropic API.
import { createRequire } from 'module';
const require = createRequire('/opt/node22/lib/node_modules/');
const { chromium, devices } = require('playwright');
const worker = (await import(process.argv[2])).default;
const m = new Map(); const kvs = { get: async (k) => m.get(k) ?? null, put: async (k, v) => m.set(k, v) };
const env = { ALLOWED_ORIGIN: 'http://localhost:8790', COACH_MODEL: 'claude-opus-5-5', COACH_DAILY_LIMIT: '40', COACH_KV: kvs, ANTHROPIC_API_KEY: 'sk-test', COACH_PASS: 'blue-army' };
let lastBody = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('api.anthropic.com')) return realFetch(url, init);
  lastBody = JSON.parse(init.body);
  const ev = [{ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://news.example/haaland', title: 'Haaland fit for Hull', encrypted_content: 'x' }] } }, { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    ...['**Verdict:** captain ', 'Haaland against Hull.\n\n', '- Home game\n- Top xG'].map((t) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: t } })),
    { type: 'content_block_stop', index: 1 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } }, { type: 'message_stop' }];
  return new Response(new ReadableStream({ start(c) { for (const e of ev) c.enqueue(new TextEncoder().encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
};
const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 14 Pro'] }); const p = await ctx.newPage(); const logs = [];
p.on('pageerror', (e) => logs.push(e.message)); p.on('console', (x) => { if (x.type() === 'error') logs.push(x.text()); });
await p.route('http://localhost:8790/coach', async (route) => {
  const rq = route.request();
  const res = await worker.fetch(new Request('http://localhost:8790/coach', { method: rq.method(), headers: rq.headers(), body: rq.postData() }), env, { waitUntil() {} });
  await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
});
await p.goto('http://localhost:8790/', { waitUntil: 'networkidle', timeout: 90000 }); await p.waitForTimeout(2000);
await p.getByRole('tab', { name: 'AI coach' }).click(); await p.waitForTimeout(300);
console.log('lock shown first:', await p.isVisible('#lock'), '| chat form hidden:', await p.isHidden('#form'));
await p.fill('#pass', 'wrong-code'); await p.click('#lock button[type=submit]');
console.log('after unlock, chat visible:', await p.isVisible('#form'), '| web toggle:', await p.isVisible('#web-wrap'));
await p.getByRole('button', { name: 'Captain pick' }).click(); await p.waitForTimeout(1500);
console.log('wrong code -> lock again:', await p.isVisible('#lock'), '| message:', await p.textContent('#lock-msg'));
await p.fill('#pass', 'blue-army'); await p.click('#lock button[type=submit]');
await p.check('#web');
await p.getByRole('button', { name: 'Captain pick' }).click(); await p.waitForTimeout(2000);
const ai = await p.$$eval('.msg.ai', (x) => x.map((e) => e.innerText));
console.log('answer:', JSON.stringify(ai.at(-1)));
console.log('request: web tool =', lastBody.tools?.[0]?.type, '| messages =', lastBody.messages.length, '| first message chars =', lastBody.messages[0].content.length, '≈ tokens', Math.round(lastBody.messages[0].content.length / 3.6));
await p.screenshot({ path: process.argv[3] });
await p.getByRole('button', { name: 'Weakest spots' }).click(); await p.waitForTimeout(1500);
console.log('2nd question: messages sent =', lastBody.messages.map((x) => x.role).join(','), '| chat bubbles =', await p.$$eval('.msg', (x) => x.length));
console.log('errors:', logs.join('\n') || '(none)');
await b.close();
