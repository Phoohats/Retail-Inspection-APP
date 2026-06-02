// Permanent rendered harness for Phase 1 per-point photos (+ 2026-06-03 review
// fixes: cap / undo-blob / offline pending). Mirrors inspect.html logic with
// stubbed uploadPhoto + IndexedDB. Run: node dev/photo-per-point-playwright.js
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const URL = 'file://' + path.resolve(__dirname, 'photo-per-point-harness.html').replace(/\\/g, '/');
let fails = 0;
const ok = (n, c, d) => { console.log((c ? '[PASS] ' : '[FAIL] ') + n + (d ? ' — ' + d : '')); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();

  // ── Case A: happy upload (success) — photo stored as cloud, not pending ──
  await page.goto(URL);
  await page.click('#addBtn'); await page.waitForTimeout(50);
  let s = await page.evaluate(() => window.__state());
  ok('A: photo added + cloud (not pending)', s.count === 1 && s.photos[0].cloud === true && s.photos[0].pending === false, JSON.stringify(s.photos[0]));
  ok('A: blob cleaned after success', s.blobs.length === 0, 'blobs=' + s.blobs.length);

  // ── Case B: CAP enforced at MAX_PHOTOS_POINT ──
  await page.goto(URL);
  const MAX = await page.evaluate(() => window.__MAX);
  for (let i = 0; i < MAX + 3; i++) { await page.click('#addBtn'); await page.waitForTimeout(20); }
  s = await page.evaluate(() => window.__state());
  ok('B: capped at MAX_PHOTOS_POINT', s.count === MAX, 'count=' + s.count + ' max=' + MAX);
  const addGone = await page.evaluate(() => !document.getElementById('addmark'));
  ok('B: add button hidden at cap', addGone);

  // ── Case C: offline upload fail → pending + queued WITH instId + blob kept ──
  await page.goto(URL + '?failupload=1');
  await page.click('#addBtn'); await page.waitForTimeout(50);
  s = await page.evaluate(() => window.__state());
  ok('C: failed upload is pending', s.count === 1 && s.photos[0].pending === true && s.photos[0].cloud === false, JSON.stringify(s.photos[0]));
  ok('C: queued with instId', s.queued.length === 1 && /defect_/.test(s.queued[0].instId), JSON.stringify(s.queued));
  ok('C: blob kept for pending photo', s.blobs.length === 1, 'blobs=' + s.blobs.length);

  // ── Case D: remove a PENDING photo then UNDO → blob NOT deleted ──
  await page.goto(URL + '?failupload=1');
  await page.click('#addBtn'); await page.waitForTimeout(50);
  await page.click('#rmBtn'); await page.waitForTimeout(20);
  await page.click('#undoBtn'); await page.waitForTimeout(400); // past the 300ms blob-delete timer
  s = await page.evaluate(() => window.__state());
  ok('D: undo restores the photo', s.count === 1, 'count=' + s.count);
  ok('D: blob KEPT after undo (not deleted by timer)', s.blobs.length === 1, 'blobs=' + s.blobs.length);

  // ── Case E: remove a PENDING photo, NO undo → blob deleted after window ──
  await page.goto(URL + '?failupload=1');
  await page.click('#addBtn'); await page.waitForTimeout(50);
  await page.click('#rmBtn'); await page.waitForTimeout(400);
  s = await page.evaluate(() => window.__state());
  ok('E: blob cleaned when not undone', s.count === 0 && s.blobs.length === 0, 'count=' + s.count + ' blobs=' + s.blobs.length);

  await browser.close();
  console.log('\n=== photo-per-point rendered: ' + (fails ? fails + ' FAILED' : 'all passed') + ' ===');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('harness error:', e.message); process.exit(2); });
