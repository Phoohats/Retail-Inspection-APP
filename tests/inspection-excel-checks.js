// Phase 2A — Excel export row restructure (one row per defect point).
// Loads the REAL src/export/inspectionExcel.js in a vm sandbox with stubbed
// globals, captures the generated HTML blob, and asserts the contract.
// Run: node tests/inspection-excel-checks.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name); }
  else { fail++; console.error('[FAIL] ' + name + ' — ' + (detail || '')); }
}

function run(inspection) {
  const captured = { html: '', clicked: false, toasts: [] };
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    window: { AnvBranding: null, InspectionSignatures: null },
    inspection: inspection,
    currentUnit: { unitNumber: '200', projectName: 'Test', project: 'Test' },
    collectMeta: function () {},
    categoryName: function (c) { return c; },
    escapeHtml: function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); },
    printDateValue: function (v) { return v; },
    showToast: function (m) { captured.toasts.push(m); },
    visibleInstances: function (arr) {
      return (arr || []).filter(function (x) { return !x || !x.deletedAt; })
        .slice().sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
    },
    Blob: function (parts) { captured.html = (parts || []).join(''); },
    URL: { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} },
    document: {
      createElement: function () { return { click: function () { captured.clicked = true; } }; },
      body: { appendChild: function () {}, removeChild: function () {} }
    },
    Date: Date, Array: Array, String: String, Math: Math
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/export/inspectionExcel.js'), 'utf8'), ctx, { filename: 'inspectionExcel.js' });
  ctx.exportThisInspection();
  return captured;
}

// Mock: item with a real photo + a pending photo, one visible instance (with a
// cloud photo) and one SOFT-DELETED instance; plus a passing item with no points.
const MOCK = { id: 'INS1', round: 1, workflowStatus: 'draft', items: [
  { id: 'it1', category: 'structure', name: 'พื้นคอนกรีต', result: 'fail', severity: 'major', note: 'พื้นยุบมุมห้อง',
    photos: [{ photoId: 'p1', downloadUrl: 'https://x.firebasestorage.app/a.jpg' }, { photoId: 'p2', pendingUpload: true }],
    instances: [
      { id: 'defect_INS1_it1_1_r1', seq: 1, result: 'fixed_pending_recheck', note: 'จุดสองรอยร้าว', photos: [{ photoId: 'p3', downloadUrl: 'https://x.firebasestorage.app/c.jpg' }], deletedAt: null },
      { id: 'defect_INS1_it1_2_r1', seq: 2, result: 'fail', note: 'จุดสามถูกลบแล้ว', photos: [], deletedAt: '2026-06-03T00:00:00Z' }
    ] },
  { id: 'it2', category: 'door', name: 'ประตูห้องนอน', result: 'pass', photos: [], instances: [] }
] };

const r = run(MOCK);
const h = r.html;

ok('export ran + triggered download (no crash)', !!h && r.clicked, 'clicked=' + r.clicked + ' htmlLen=' + h.length);
ok('header has จุดที่ + ตำแหน่งบนแบบ columns', h.indexOf('จุดที่') !== -1 && h.indexOf('ตำแหน่งบนแบบ') !== -1);
// 1) item point #1 appears as a row
ok('item point #1 row present', h.indexOf('พื้นคอนกรีต') !== -1 && h.indexOf('พื้นยุบมุมห้อง') !== -1);
// 2) each (visible) instance point appears as its own row
ok('instance point #2 row present', h.indexOf('จุดสองรอยร้าว') !== -1);
// 3) soft-deleted instance excluded
ok('soft-deleted instance EXCLUDED', h.indexOf('จุดสามถูกลบแล้ว') === -1, 'deleted point must not appear');
// 4) photo links from item.photos AND instance.photos do not crash + render
ok('item.photo cloud link rendered', h.indexOf('https://x.firebasestorage.app/a.jpg') !== -1);
ok('instance.photo cloud link rendered', h.indexOf('https://x.firebasestorage.app/c.jpg') !== -1);
// 5) pending photo shows text, not a broken link
ok('pending photo shows (รออัปโหลด) text', h.indexOf('(รออัปโหลด)') !== -1);
ok('pending photo not a broken href', h.indexOf('href=""') === -1);
// 6) warn fired about pending photos
ok('pending-photo warn toast fired', r.toasts.some(function (t) { return /ยังไม่ขึ้น cloud/.test(t); }), JSON.stringify(r.toasts));

// Row count sanity: it1 (#1) + 1 visible instance + it2 (#1) = 3 point rows.
const trCount = (h.match(/<tr>/g) || []).length;
ok('point rows = 3 (item1 + 1 visible inst + item2) + headers', trCount >= 3, 'tr count=' + trCount);

// Empty inspection still exports without crashing (regression).
const r2 = run({ id: 'INS2', items: [] });
ok('empty inspection still exports', !!r2.html && r2.clicked && r2.html.indexOf('ยังไม่มีรายการตรวจ') !== -1);

// ── static contracts ──
const src = fs.readFileSync(path.join(root, 'src/export/inspectionExcel.js'), 'utf8');
ok('photoLinks takes a photos array', /function photoLinks\(photos\)/.test(src));
ok('one-row-per-point via pointRow + instances', /function pointRow\(/.test(src) && /insts\.forEach/.test(src));
ok('uses visibleInstances (soft-delete aware)', /visibleInstances\(item\.instances/.test(src));
ok('position-on-plan placeholder reserved', /ตำแหน่งบนแบบ/.test(src));

console.log('\n=== inspection-excel: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
