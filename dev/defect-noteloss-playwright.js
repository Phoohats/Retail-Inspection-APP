// Rendered repro for defect note-loss bug 2A (Thai-IME / re-render).
// Local sandbox ONLY — not part of `npm run check`. Run:
//   node dev/defect-noteloss-playwright.js
// Proves: (C) the bug reproduces without the harvest fix (negative control),
//         (A) normal typing survives a re-render, and
//         (B) an un-committed (IME-style) value survives a re-render WITH the fix.
'use strict';
const { chromium } = require('playwright');
const path = require('path');

const URL = 'file://' + path.resolve(__dirname, 'defect-noteloss-harness.html').replace(/\\/g, '/');
let fails = 0;
function ok(name, cond, detail) {
  console.log((cond ? '[PASS] ' : '[FAIL] ') + name + (detail ? ' — ' + detail : ''));
  if (!cond) fails++;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();

  // ── Case A (fix ON): real typing fires oninput → survives re-render ──
  await page.goto(URL + '?fix=1');
  await page.click('#addBtn');                                   // point #2
  await page.click('textarea[data-dp-inst="i_1"]');
  await page.type('textarea[data-dp-inst="i_1"]', 'typed-note'); // fires input events
  await page.click('#addBtn');                                   // point #3 → re-render
  let m = await page.evaluate(() => window.__model());
  ok('A: typed note survives re-render (fix on)', m[0] && m[0].note === 'typed-note', JSON.stringify(m[0]));

  // ── Case B (fix ON): IME-style value set WITHOUT firing oninput → harvest saves it ──
  await page.goto(URL + '?fix=1');
  await page.click('#addBtn');                                   // point #2
  // simulate a Thai-IME composing buffer: value present in DOM but no input event fired
  await page.$eval('textarea[data-dp-inst="i_1"]', el => { el.value = 'ime-uncommitted'; });
  await page.click('#addBtn');                                   // point #3 → re-render (harvest runs first)
  m = await page.evaluate(() => window.__model());
  ok('B: IME-uncommitted note survives re-render (fix on)', m[0] && m[0].note === 'ime-uncommitted', JSON.stringify(m[0]));

  // ── Case C (NEGATIVE CONTROL, fix OFF via ?naive=1): same IME path → note LOST ──
  await page.goto(URL + '?naive=1');
  await page.click('#addBtn');
  await page.$eval('textarea[data-dp-inst="i_1"]', el => { el.value = 'ime-uncommitted'; });
  await page.click('#addBtn');
  m = await page.evaluate(() => window.__model());
  ok('C: bug reproduces WITHOUT harvest (note lost)', m[0] && m[0].note === '', 'note=' + JSON.stringify(m[0] && m[0].note));

  await browser.close();
  console.log('\n=== defect-noteloss rendered repro: ' + (fails ? fails + ' FAILED' : 'all passed') + ' ===');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('harness error:', e.message); process.exit(2); });
