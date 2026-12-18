// Checks the dashboard still loads when playerdb.js is blocked (content blockers), using site/ from this checkout.
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
(async () => {
  const b = await chromium.launch();
  for (const block of [false, true]) {
    const c = await b.newContext({ ...devices['iPhone 14 Pro'] }); const p = await c.newPage(); const e = [];
    p.on('pageerror', (x) => e.push('PAGE ' + x.message));
    await p.route(/vladde04\.github\.io\/fpl-live\/.*/, (r) => { const u = new URL(r.request().url()); const f = u.pathname.replace('/fpl-live/', '') || 'index.html'; if (block && f === 'playerdb.js') return r.abort(); const fp = path.join(path.join(__dirname, '..', 'site'), f); if (!fs.existsSync(fp)) return r.continue(); r.fulfill({ contentType: f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : 'text/html', body: fs.readFileSync(fp) }); });
    await p.goto('https://vladde04.github.io/fpl-live/#players'); await p.waitForTimeout(8000);
    console.log(block ? 'playerdb BLOCKED:' : 'normal:', 'rank', await p.textContent('#k-rank'), '| players:', (await p.textContent('#ps-rows')).slice(0, 60).replace(/\s+/g, ' '), '| errors', e);
    await c.close();
  }
  await b.close();
})();
