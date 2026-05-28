/* eslint-disable */
// ============================================================
// capture-userguide-shots.js (2026-05-29)
//
// Captures the screenshots used in marketing/userguide.html
// (the Sales / User-Guide PDF deck). Pulls from the LIVE
// production URL so the deck reflects what prospects see today.
//
// Output: marketing/userguide/*.jpg
//
// Run: node scripts/capture-userguide-shots.js
// Re-run after UI / brand changes.
// ============================================================

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.PICHANG_URL || 'https://retail-inspection-app-9783d.web.app';
const OUT = path.resolve(__dirname, '..', 'marketing', 'userguide');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

async function shot(page, file, opts = {}) {
  if (opts.scrollY != null) {
    await page.evaluate((y) => window.scrollTo(0, y), opts.scrollY);
    await page.waitForTimeout(400);
  } else if (opts.scrollTo) {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
    }, opts.scrollTo);
    await page.waitForTimeout(500);
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
  }
  const out = path.join(OUT, file);
  await page.screenshot({ path: out, fullPage: !!opts.full, type: 'jpeg', quality: 90 });
  console.log('  → ' + file + ' (' + (fs.statSync(out).size / 1024).toFixed(1) + ' KB)');
}

(async () => {
  console.log('User-guide capture from ' + BASE);
  const browser = await chromium.launch({ headless: true });

  // ── DESKTOP — 1280×900 @2x ────────────────────────────────
  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2
  });
  const d = await desktop.newPage();

  console.log('\n[desktop] /');
  await d.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await d.waitForTimeout(5000); // wait for mock rooms to render
  await shot(d, 'd1-home-rooms.jpg', { delay: 1000 });

  console.log('\n[desktop] /inspect.html?roomId=mock-1');
  await d.goto(BASE + '/inspect.html?roomId=mock-1', { waitUntil: 'domcontentloaded' });
  await d.waitForTimeout(5500);
  await shot(d, 'd2-inspect-form.jpg');
  // scroll to mid form to show the checklist + Pass/Fail/NA chips
  await shot(d, 'd2b-inspect-mid.jpg', { scrollY: 700 });

  console.log('\n[desktop] /dashboard.html');
  await d.goto(BASE + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await d.waitForTimeout(5500);
  await shot(d, 'd3-dashboard.jpg');
  await shot(d, 'd3b-dashboard-charts.jpg', { scrollY: 520 });

  console.log('\n[desktop] /defects.html');
  await d.goto(BASE + '/defects.html', { waitUntil: 'domcontentloaded' });
  await d.waitForTimeout(5000);
  await shot(d, 'd4-defects.jpg');

  console.log('\n[desktop] /pricing.html');
  await d.goto(BASE + '/pricing.html', { waitUntil: 'domcontentloaded' });
  await d.waitForTimeout(3500);
  await shot(d, 'd5-pricing-hero.jpg');
  await shot(d, 'd5b-pricing-cards.jpg', { scrollTo: '.price-grid, .pricing-grid, [id="pricing"]' });

  await desktop.close();

  // ── MOBILE — iPhone-ish 375×812 @2x ───────────────────────
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
  });
  const m = await mobile.newPage();

  console.log('\n[mobile] / (welcome + rooms)');
  await m.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await m.waitForTimeout(5000);
  await shot(m, 'm1-mobile-home-top.jpg');
  await shot(m, 'm1b-mobile-home-rooms.jpg', { scrollY: 600 });

  console.log('\n[mobile] /inspect.html?roomId=mock-1');
  await m.goto(BASE + '/inspect.html?roomId=mock-1', { waitUntil: 'domcontentloaded' });
  await m.waitForTimeout(5500);
  await shot(m, 'm2-mobile-inspect-top.jpg');
  await shot(m, 'm2b-mobile-inspect-checklist.jpg', { scrollY: 500 });

  console.log('\n[mobile] /pricing.html');
  await m.goto(BASE + '/pricing.html', { waitUntil: 'domcontentloaded' });
  await m.waitForTimeout(3500);
  await shot(m, 'm3-mobile-pricing.jpg');

  await mobile.close();
  await browser.close();

  console.log('\nDone. Files in: ' + OUT);
})().catch(err => { console.error(err); process.exit(1); });
