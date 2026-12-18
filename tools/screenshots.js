// Phone-sized screenshots of the LIVE site's main tabs into ./shots/ (create the folder first).
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch(); const c = await b.newContext({ ...devices['iPhone 14 Pro'] }); const p = await c.newPage();
  await p.goto('https://vladde04.github.io/fpl-live/?v=' + Date.now());
  await p.waitForFunction(() => document.querySelector('#k-rank') && /\d/.test(document.querySelector('#k-rank').textContent), null, { timeout: 60000 });
  for (const t of ['overview', 'squad', 'players', 'plan', 'coach']) {
    await p.evaluate((t) => { location.hash = t; }, t);
    if (t === 'players') await p.waitForSelector('#ps-rows td.f', { timeout: 60000 });
    await p.waitForTimeout(1500); await p.evaluate((t) => { const el = document.getElementById(t); window.scrollTo(0, t === 'overview' ? 0 : el.getBoundingClientRect().top + scrollY - 70); if (t === 'players') { document.querySelector('#ps-rows').closest('.scroll').scrollIntoView(); scrollBy(0, -60); } }, t); await p.waitForTimeout(400);
    await p.screenshot({ path: `shots/${t}.png` });
  }
  console.log(await p.evaluate(() => [...document.querySelectorAll('.tab')].map((b) => b.textContent).join(', ')));
  await b.close();
})();
