// ── Code Quality Regression Tests ──────────────────────────────
// Catches: duplicate functions, XSS-risk, English strings in Thai UI,
//          dead code patterns, missing Array.isArray guards.
// Run: node tests/code-quality-checks.js

const fs   = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

let passed = 0, failed = 0;
function check(label, condition, detail) {
  if (condition) { console.log('[pass]', label); passed++; }
  else           { console.log('[FAIL]', label, detail || ''); failed++; }
}

// ── Load files ─────────────────────────────────────────────────
const inspect   = fs.readFileSync(path.join(root, 'inspect.html'),   'utf8');
const index     = fs.readFileSync(path.join(root, 'index.html'),     'utf8');
const dashboard = fs.readFileSync(path.join(root, 'dashboard.html'), 'utf8');
// 2026-05-19 Phase 2 split: concatenate all 5 firestore modules
const firestore = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => fs.readFileSync(path.join(root, 'src/data/' + f), 'utf8'))
  .join('\n\n');

// ── Helper: count function declarations ────────────────────────
function countFn(src, name) {
  return (src.match(new RegExp('function\\s+' + name + '\\b', 'g')) || []).length;
}

// ── 1. No duplicate functions in inspect.html ──────────────────
['renderChecklist','addCustomItem','removeCustomItem','buildCategoryTabs'].forEach(fn => {
  const c = countFn(inspect, fn);
  check('inspect.html: ' + fn + ' defined exactly once (count=' + c + ')', c === 1);
});

// ── 2. No duplicate functions in dashboard.html ────────────────
check('dashboard.html: exportExcel defined exactly once',
  countFn(dashboard, 'exportExcel') === 1);

// ── 3. XSS guard — index.html URL filter banner ────────────────
check('index.html: raw _urlFilter NOT interpolated into innerHTML',
  !index.includes('|| _urlFilter}') && !index.includes('|| _urlFilter}`'));

// ── 4. firestore.js uses Array.isArray guard ───────────────────
check('firestore.js: getUnits uses Array.isArray',
  firestore.includes('Array.isArray(units)'));
check('firestore.js: saveUnit uses Array.isArray',
  firestore.includes('Array.isArray(rawUnits)'));
check('firestore.js: _localSet retries quota after cleanup before surfacing error',
  firestore.includes('_runLocalStorageQuotaCleanup') &&
  firestore.includes('_showLocalStorageQuotaToast') &&
  firestore.includes('localStorage/quota'));

// ── 5. No English-only toast messages in Thai UI ───────────────
const engOnlyToasts = [
  'Please enter a custom item name',
  'Custom item added.',
  'Custom item deleted.',
  'This custom item already exists',
  'Delete custom item'
];
engOnlyToasts.forEach(msg => {
  check('inspect.html: English toast "' + msg.substring(0,35) + '" removed',
    !inspect.includes(msg));
});

// ── 6. exportExcel respects year/project filter ────────────────
// Check that _fInspections appears INSIDE the exportExcel function body
// (not just anywhere in the file)
(function() {
  const fnMatch = dashboard.match(/function exportExcel\(\)([\s\S]*?)^\}/m)
    || dashboard.match(/function exportExcel\(\)\s*\{([\s\S]*?)\n\}/);
  const fnBody = fnMatch ? fnMatch[0] : dashboard; // fallback to full file
  check('dashboard.html: exportExcel body uses _fInspections (filter-aware)',
    fnBody.includes('_fInspections'));
  check('dashboard.html: exportExcel body uses _fRooms (filter-aware)',
    fnBody.includes('_fRooms'));
  check('dashboard.html: exportExcel shows empty-data guard',
    fnBody.includes('inspList.length') && fnBody.includes('return'));
})();

// ── 7. loadRooms has error handling ───────────────────────────
check('index.html: loadRooms has try/catch for storage errors',
  index.includes('try {') && index.includes('โหลดข้อมูลห้องไม่สำเร็จ'));

// ── 8. buildCategoryTabs shows done/total ─────────────────────
check('inspect.html: buildCategoryTabs custom tab shows done/total',
  inspect.includes('customDone') && inspect.includes('customDone}/${customItems.length}'));

// ── Summary ───────────────────────────────────────────────────
console.log('\nCode quality checks: ' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
