// Tests the coach's Read aloud with a fake speech engine (no audio, no coach question used): serves this checkout's
// site/ under the live URL, seeds two saved answers (English and Swedish), then checks voice choice, the cleaned-up
// text, highlighting, pause/resume, speed, stop, the floating player and the Voice panel.
// Usage: node tools/check-readaloud.js   (screenshots go to ./shots/readaloud-*.png)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const EN = "**Verdict: triple captain Haaland in GW16.**\n- Man City host Hull (H): xG 2.9, the best fixture of the week.\n- Sell Isak → Thiago (£7.5m), a -4 hit is not worth it.\n- Check team news before the deadline at 12:00.";
const SV = "**Kör trippelkapten på Haaland i GW16.**\n- City möter Hull hemma och har ligans bästa xG.\n- Sälj Isak → Thiago för £7.5m, det är värt det nu.";
(async () => {
  fs.mkdirSync('shots', { recursive: true });
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route(/vladde04\.github\.io\/fpl-live\/.*/, (r) => { const u = new URL(r.request().url()); const f = u.pathname.replace('/fpl-live/', '') || 'index.html'; const fp = path.join(__dirname, '..', 'site', f); if (!fs.existsSync(fp)) return r.continue(); r.fulfill({ contentType: f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : f.endsWith('.png') ? 'image/png' : 'text/html', body: fs.readFileSync(fp) }); });
  await p.addInitScript(([en, sv]) => {
    localStorage.setItem('fpl-coach-chat-v1', JSON.stringify([{ role: 'user', content: 'Captain?' }, { role: 'assistant', content: en }, { role: 'user', content: 'Kapten?' }, { role: 'assistant', content: sv }]));
    const V = [['Fred', 'en-US'], ['Daniel', 'en-GB'], ['Serena (Premium)', 'en-GB'], ['Alva', 'sv-SE'], ['Klara (Enhanced)', 'sv-SE'], ['Grandpa (Swedish (Sweden))', 'sv-SE']].map(([name, lang]) => ({ name, lang, voiceURI: 'v:' + name, localService: true, default: false }));
    window.__said = [];
    const s = { speaking: false, pending: false, paused: false, cur: null, getVoices: () => V, addEventListener() {},
      speak(u) { this.cur = u; this.speaking = true; window.__said.push({ text: u.text, voice: u.voice && u.voice.name, rate: u.rate }); setTimeout(() => { if (this.cur !== u) return; u.onstart && u.onstart({}); this.t = setTimeout(() => { if (this.cur !== u) return; this.speaking = false; this.cur = null; u.onend && u.onend({}); }, 400); }, 10); },
      cancel() { const u = this.cur; this.cur = null; this.speaking = false; clearTimeout(this.t); if (u && u.onerror) u.onerror({ error: 'interrupted' }); },
      pause() {}, resume() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: s });
    window.SpeechSynthesisUtterance = function (t) { this.text = t; this.rate = 1; this.volume = 1; };
  }, [EN, SV]);
  await p.goto('https://vladde04.github.io/fpl-live/#coach'); await p.waitForTimeout(2500);
  const ais = p.locator('.msg.ai');
  console.log('answers with Read aloud:', await p.locator('.msg.ai .act.ra').count());
  await ais.nth(0).locator('.act.ra').click(); await p.waitForTimeout(150);
  console.log('playing button:', await ais.nth(0).locator('.act.ra').innerText(), '| highlighted:', await ais.nth(0).locator('.speaking').innerText());
  await p.screenshot({ path: 'shots/readaloud-playing.png' });
  await ais.nth(0).locator('.act.rate').click();
  await ais.nth(0).locator('.act.ra').click(); const n1 = (await p.evaluate(() => window.__said.length)); await p.waitForTimeout(800);
  console.log('paused:', await ais.nth(0).locator('.act.ra').innerText(), '| nothing new while paused:', n1 === await p.evaluate(() => window.__said.length));
  await ais.nth(0).locator('.act.ra').click(); await p.waitForTimeout(3500);
  console.log('finished, reading class gone:', !(await ais.nth(0).getAttribute('class')).includes('reading'));
  await ais.nth(1).locator('.act.ra').click(); await p.waitForTimeout(100);
  await p.click('.tab[data-t="squad"]'); await p.waitForTimeout(300);
  console.log('floating player on another tab:', await p.locator('#player').isVisible());
  await p.screenshot({ path: 'shots/readaloud-player.png' });
  await p.click('#player [data-a="stop"]'); await p.waitForTimeout(100);
  console.log('player hidden after stop:', !(await p.locator('#player').isVisible()));
  await p.click('.tab[data-t="coach"]'); await p.click('#voice-btn'); await p.waitForTimeout(300);
  console.log('voices offered:', (await p.locator('#v-en option').allInnerTexts()).join(' / '), '||', (await p.locator('#v-sv option').allInnerTexts()).join(' / '));
  await p.locator('#vset').screenshot({ path: 'shots/readaloud-voice.png' });
  console.log('\nspoken:'); for (const s of await p.evaluate(() => window.__said)) console.log(` [${s.voice}, ${s.rate}×] ${s.text}`);
  console.log('errors:', errs);
  await b.close();
})();
