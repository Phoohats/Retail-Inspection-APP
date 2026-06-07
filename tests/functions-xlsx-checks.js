// Phase 2B-1 — unit test for the PURE server xlsx builder.
// Build a workbook with an embedded image, then RELOAD the produced bytes
// and assert the rows + embedded image survived. No emulator, no Firebase.
// Run: node tests/functions-xlsx-checks.js
'use strict';

const { buildInspectionWorkbook } = require('../functions/inspectionXlsx.js');
// Reload with the SAME ExcelJS the builder uses (functions/node_modules).
const ExcelJS = require('../functions/node_modules/exceljs');

// Minimal JPEG byte sequence (SOI … EOI). ExcelJS stores image media bytes
// verbatim — it does not decode — so this is enough to exercise embedding.
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

(async function () {
  const data = {
    sheetName: 'Inspection',
    points: [
      { no: 1, category: 'structure', categoryLabel: 'โครงสร้าง', name: 'คาน',
        pointNo: '1', result: 'fail', severity: 'major', note: 'ร้าว', forcePass: '',
        photoIds: ['ph1', 'ph2'], planKey: 's01|' },
      { no: 2, category: 'finish', categoryLabel: 'งานสี', name: 'ผนัง',
        pointNo: '1', result: 'pass', severity: '', note: '', forcePass: '',
        photoIds: [], planKey: 'w01|' },
    ],
    images: {
      ph1: { buffer: JPEG, extension: 'jpeg' },
      ph2: { buffer: JPEG, extension: 'jpg' },   // exercises jpg→jpeg normalize
    },
    // R4 — only the first point has a baked plan thumbnail (the Fail item with
    // a placed pin). The 'w01|' point has no entry → no plan cell.
    planImages: {
      's01|': { buffer: JPEG, extension: 'jpeg', label: 'ชั้น 35' },
    },
    planEnabled: true,   // plan-pin feature on → the "ตำแหน่งบนแบบ" column appears
  };

  const buf = await buildInspectionWorkbook(data);
  ok('returns-buffer', Buffer.isBuffer(buf) && buf.length > 0, buf.length + ' bytes');
  ok('xlsx-is-zip', buf[0] === 0x50 && buf[1] === 0x4b, 'PK zip header (real .xlsx, not HTML)');

  // Reload the produced bytes — proves it is a parseable workbook.
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  ok('worksheet-loads', !!ws, ws && ws.name);
  ok('header-row', ws.getRow(1).getCell(1).value === '#'
    && ws.getRow(1).getCell(9).value === 'ภาพ'
    && ws.getRow(1).getCell(10).value === 'ตำแหน่งบนแบบ', 'columns match Phase 2A + plan column');
  ok('two-point-rows', ws.actualRowCount >= 3, 'header + 2 points = ' + ws.actualRowCount);
  ok('point-cells', ws.getRow(2).getCell(3).value === 'คาน'
    && ws.getRow(2).getCell(6).value === 'สำคัญ', 'name + severity label rendered');
  ok('pass-row-no-severity', ws.getRow(3).getCell(6).value === '-', 'pass row shows "-" not a label');

  // R4 — the plan column shows the floor label text for the pinned point only.
  ok('plan-label-on-pinned-row', ws.getRow(2).getCell(10).value === 'ชั้น 35',
     'pinned Fail row carries the floor label in the "ตำแหน่งบนแบบ" cell');
  ok('plan-label-absent-when-unpinned', !ws.getRow(3).getCell(10).value,
     'a point with no baked plan leaves the plan cell empty');

  const imgs = typeof ws.getImages === 'function' ? ws.getImages() : [];
  // 2 photos + 1 plan thumbnail = 3 anchored images.
  ok('images-embedded', imgs.length >= 3, imgs.length + ' image(s) anchored (expected 3: 2 photos + 1 plan)');
  // The plan image must be anchored in column 10 (0-based col 9).
  ok('plan-image-in-plan-col', imgs.some(function (im) { return im.range && im.range.tl && im.range.tl.nativeCol === 9; }),
     'a plan thumbnail is anchored in the ตำแหน่งบนแบบ column (nativeCol 9)');
  const media = wb.media || (wb.model && wb.model.media) || [];
  ok('media-stored', media.length >= 1, media.length + ' media blob(s) in workbook');

  // ── Conditional column: plan OFF → the "ตำแหน่งบนแบบ" column must NOT appear ──
  {
    const off = await buildInspectionWorkbook({
      sheetName: 'NoPlan',
      points: [{ no: 1, category: 'structure', name: 'คาน', pointNo: '1', result: 'fail', severity: 'minor', note: 'x', forcePass: '', photoIds: [] }],
      images: {},
      planEnabled: false,
    });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(off);
    const ws2 = wb2.worksheets[0];
    ok('plan-col-hidden-when-off', ws2.getRow(1).getCell(9).value === 'ภาพ' && !ws2.getRow(1).getCell(10).value,
       'plan OFF → 9 columns (no ตำแหน่งบนแบบ), col 10 empty');
  }

  // ── Optional brand logo (2026-06-07) → top band; header shifts to row 2 ──
  {
    const withLogo = await buildInspectionWorkbook({
      sheetName: 'Logo',
      points: [{ no: 1, category: 'structure', name: 'คาน', pointNo: '1', result: 'pass', severity: '', note: '', forcePass: '', photoIds: [] }],
      images: {},
      planEnabled: false,
      logo: { buffer: JPEG, extension: 'png', width: 140, height: 40 },
    });
    const wbL = new ExcelJS.Workbook();
    await wbL.xlsx.load(withLogo);
    const wsL = wbL.worksheets[0];
    ok('logo-header-shifts-to-row2', wsL.getRow(2).getCell(1).value === '#', 'with a logo the header moves to row 2');
    ok('logo-data-at-row3', wsL.getRow(3).getCell(3).value === 'คาน', 'first data point lands on row 3 under the logo band');
    const limgs = typeof wsL.getImages === 'function' ? wsL.getImages() : [];
    ok('logo-image-embedded', limgs.length >= 1, limgs.length + ' image(s) — brand logo anchored');
    ok('logo-anchored-top', limgs.some(function (im) { return im.range && im.range.tl && im.range.tl.nativeRow === 0; }), 'logo anchored in the top band (nativeRow 0)');
  }

  console.log('\n=== functions-xlsx: ' + pass + ' passed, ' + fail + ' failed ===');
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.error('[FAIL] threw', e && e.stack || e);
  process.exit(1);
});
