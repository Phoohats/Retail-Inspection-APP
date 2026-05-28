/* eslint-disable */
// ============================================================
// build-userguide-pdf.js (2026-05-29)
//
// Renders marketing/userguide.html → a single 10-slide PDF
// (16:9 landscape, 1280×720 CSS px per page).
//
// Usage:  node scripts/build-userguide-pdf.js
// Output: marketing/PiChang-Inspect-Sales-Deck-<YYYYMMDD>.pdf
// ============================================================

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const HTML  = path.resolve(__dirname, '..', 'marketing', 'userguide.html');
const OUT_DIR = path.resolve(__dirname, '..', 'marketing');
const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const OUT = path.join(OUT_DIR, 'PiChang-Inspect-Sales-Deck-' + today + '.pdf');

(async () => {
  if (!fs.existsSync(HTML)) {
    console.error('Missing: ' + HTML);
    process.exit(1);
  }
  console.log('Rendering ' + HTML);

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2
  });
  const page = await ctx.newPage();

  // file:// URL so Playwright reads relative img paths inside marketing/
  const fileUrl = 'file:///' + HTML.replace(/\\/g, '/');
  await page.goto(fileUrl, { waitUntil: 'networkidle', timeout: 30000 });

  // Wait an extra beat to let Google Fonts settle in (Sarabun + Cormorant)
  await page.waitForFunction(() => document.fonts && document.fonts.ready).catch(() => {});
  await page.waitForTimeout(1500);

  await page.pdf({
    path: OUT,
    width:  '1280px',
    height: '720px',
    printBackground: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
    preferCSSPageSize: true
  });

  await browser.close();
  const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
  console.log('Done. → ' + OUT + ' (' + kb + ' KB)');
})().catch(err => { console.error(err); process.exit(1); });
