// Empirical proof: tapping the room card BODY vs the "ตรวจ" button produces the
// IDENTICAL navigation URL. Runs the verbatim roomCard()+openInspection() from
// index.html (via dev/cardtap-harness.html). Mobile viewport + real taps.
// Run: node dev/cardtap-proof-playwright.js
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const URL = 'file://' + path.resolve(__dirname, 'cardtap-harness.html').replace(/\\/g, '/');
let fails = 0;
const ok = (n, c, d) => { console.log((c ? '[PASS] ' : '[FAIL] ') + n + (d ? ' — ' + d : '')); if (!c) fails++; };

async function tapAndCaptureURL(page, selector) {
  let captured = null;
  await page.route('**/inspect.html*', route => { captured = route.request().url(); route.abort(); });
  await page.click(selector);
  await page.waitForTimeout(150);
  await page.unroute('**/inspect.html*');
  return captured;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();

  await page.goto(URL);
  const cardUrl = await tapAndCaptureURL(page, '#cardbody');     // tap the card BODY
  await page.goto(URL);
  const btnUrl = await tapAndCaptureURL(page, '#btnInspect');    // tap the ตรวจ button
  await page.goto(URL);
  // tapping แก้ไข/ลบ inside action-col must NOT navigate (stopPropagation)
  let editNav = null;
  await page.route('**/inspect.html*', r => { editNav = r.request().url(); r.abort(); });
  await page.click('text=แก้ไข'); await page.waitForTimeout(120);
  await page.unroute('**/inspect.html*');

  console.log('card-body URL :', cardUrl);
  console.log('ตรวจ-button URL:', btnUrl);

  ok('card body navigates', !!cardUrl, cardUrl || 'no nav');
  ok('ตรวจ button navigates', !!btnUrl, btnUrl || 'no nav');
  ok('card tap === ตรวจ button (IDENTICAL URL)', cardUrl === btnUrl, cardUrl === btnUrl ? 'same' : 'DIFFERENT');
  ok('both target ?roomId=unit_mptzqzop_fvrewq', /[?&]roomId=unit_mptzqzop_fvrewq$/.test(cardUrl || ''), cardUrl);
  ok('แก้ไข button does NOT navigate (stopPropagation works)', editNav === null, editNav || 'no nav (correct)');

  await browser.close();
  console.log('\n=== cardtap proof: ' + (fails ? fails + ' FAILED' : 'all passed — card tap and ตรวจ button are identical') + ' ===');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('harness error:', e.message); process.exit(2); });
