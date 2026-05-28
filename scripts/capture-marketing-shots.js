/* eslint-disable */
// ============================================================
// capture-marketing-shots.js (2026-05-28)
//
// Headless screenshot capture of the 5 marketing shots used in
// DM / pitch / landing page. Output: marketing/*.jpg
//
// Usage:
//   1. Start local Firebase Hosting:  npm run serve
//      (in another terminal — script needs the app on localhost)
//   2. Run:  node scripts/capture-marketing-shots.js
//   3. Inspect:  marketing/*.jpg
//
// Re-run after UI/branding changes to keep marketing in sync.
// Headless — no human interaction required.
// ============================================================

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE_URL = process.env.PICHANG_URL || 'http://localhost:5000';
const OUT_DIR = path.resolve(__dirname, '..', 'marketing');

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

async function shot(page, filename, opts = {}) {
  await page.waitForTimeout(opts.delay || 1200);
  if (opts.scrollTo) {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView({ behavior: 'instant', block: 'center' });
    }, opts.scrollTo);
    await page.waitForTimeout(400);
  } else if (typeof opts.scrollY === 'number') {
    await page.evaluate((y) => window.scrollTo(0, y), opts.scrollY);
    await page.waitForTimeout(300);
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
  }
  const out = path.join(OUT_DIR, filename);
  await page.screenshot({ path: out, fullPage: false, type: 'jpeg', quality: 88 });
  console.log('  → ' + filename + '  (' + (fs.statSync(out).size / 1024).toFixed(1) + ' KB)');
}

(async () => {
  console.log('Capturing marketing shots from ' + BASE_URL);
  const browser = await chromium.launch({ headless: true });

  // ── Shot 1 + 2 — desktop pricing ───────────────────────────
  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2 // crisp screenshots
  });
  const page1 = await desktop.newPage();
  console.log('\n[desktop] /pricing.html');
  await page1.goto(BASE_URL + '/pricing.html', { waitUntil: 'networkidle' });
  await shot(page1, '01-hero-pricing.jpg', { delay: 1500 });
  await shot(page1, '02-pain-points.jpg', { scrollTo: '.pain-grid' });
  await desktop.close();

  // ── Shot 3, 4, 5 — mobile (iPhone-ish) ─────────────────────
  const mobile = await browser.newContext({
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
  });
  const page2 = await mobile.newPage();

  console.log('\n[mobile] / (signed-out home)');
  await page2.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
  await shot(page2, '03-mobile-home-welcome.jpg', { delay: 2200 });
  await shot(page2, '04-mobile-room-list.jpg', { scrollY: 720, delay: 600 });

  console.log('\n[mobile] /inspect.html?roomId=mock-1');
  await page2.goto(BASE_URL + '/inspect.html?roomId=mock-1', { waitUntil: 'networkidle' });
  await shot(page2, '05-mobile-inspect-form.jpg', { delay: 2500 });

  await mobile.close();
  await browser.close();

  console.log('\nDone. Files in: ' + OUT_DIR);
  console.log('Use these in DMs, LinkedIn, ads, pitch decks.');
})().catch(err => { console.error(err); process.exit(1); });
