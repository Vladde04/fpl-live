// Opens the live site URL in Chromium but serves site/ from this checkout instead, so you test local changes against
// the real Worker and FPL data. Checks the Players tab, then asks the AI coach one question (free engine, counts
// against the daily limit). Usage: node tools/check-site.js "Your coach question"
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const Q = process.argv[2] || 'Best defenders under £5.5m with good fixtures?';
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.route(/vladde04\.github\.io\/fpl-live\/.*/, (r) => { const u = new URL(r.request().url()); let f = u.pathname.replace('/fpl-live/', '') || 'index.html'; const fp = path.join(path.join(__dirname, '..', 'site'), f); if (!fs.existsSync(fp)) return r.continue(); r.fulfill({ contentType: f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : f.endsWith('.png') ? 'image/png' : 'text/html', body: fs.readFileSync(fp) }); });
  p.on('request', (r) => { if (r.url().endsWith('/coach') && r.method() === 'POST') { const b = JSON.parse(r.postData()); const l = b.messages[b.messages.length - 1]; console.log('  POST /coach', b.messages.length, 'msgs, last', l.role, l.role === 'tool' ? l.content.slice(0, 160) : '', b.tools ? '(tools)' : ''); } });
  const t0 = Date.now();
  await p.goto('https://vladde04.github.io/fpl-live/#players');
  await p.waitForSelector('#ps-rows tr td.f', { timeout: 60000 });
  console.log('players tab loaded in', (Date.now() - t0) / 1000, 's;', await p.textContent('#ps-count'));
  await p.screenshot({ path: 'players.png' }); // written to the current folder
  await p.click('#ps-pos button[data-p="DEF"]'); await p.selectOption('#ps-max', '5.5'); await p.click('#ps-sort button[data-s="fixtures"]');
  await p.waitForTimeout(300);
  console.log(await p.$$eval('#ps-rows tr', (rs) => rs.slice(0, 6).map((r) => [...r.cells].slice(0, 13).map((c) => c.innerText.replace(/\n/g, ' ')).join(' | ')).join('\n')));
  console.log(await p.$$eval('#tp-rows tr', (rs) => rs.slice(0, 4).map((r) => [...r.cells].slice(0, 6).map((c) => c.innerText.replace(/\n/g, ' ')).join(' | ')).join('\n')));
  await p.screenshot({ path: 'players-def.png', fullPage: false });
  await p.goto('https://vladde04.github.io/fpl-live/#coach'); await p.waitForTimeout(3000);
  await p.fill('#q', Q); const t1 = Date.now(); await p.click('#send');
  let lastT = ''; const iv = setInterval(async () => { try { const t = await p.$eval('.msg.ai:last-of-type', (e) => e.innerText); if (t !== lastT && /Looking/.test(t)) { console.log('  progress:', t); lastT = t; } } catch {} }, 2000);
  await p.waitForFunction(() => !document.querySelector('#send').disabled, null, { timeout: 300000 });
  clearInterval(iv);
  console.log('coach seconds:', (Date.now() - t1) / 1000);
  console.log(await p.$$eval('.msg', (ms) => ms.slice(-1).map((m) => m.className + ': ' + m.innerText).join('\n')));
  console.log('errors:', errs);
  await b.close();
})();
