// Regression: new/opened room must render a non-empty checklist, draft with
// empty items must be repaired, and a failed unit load must NOT show an active
// Save/Sign that pretends it can create a checklist.
// Static source checks (mirrors add-room-regression.js style). No DOM/Firebase.
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');

let fails = 0;
function check(name, cond, detail) {
  if (cond) { console.log('[pass] ' + name); }
  else { fails++; console.error('[fail] ' + name + ': ' + (detail || '')); }
}

// 1 — ensureChecklistItems() exists and is draft-only (never mutate final)
check('ensureChecklistItems exists',
  /function ensureChecklistItems\s*\(/.test(html), 'helper missing');
check('ensureChecklistItems is draft-only',
  /function ensureChecklistItems[\s\S]{0,320}workflowStatus === ['"]draft['"]/.test(html),
  'must gate on draft so submitted/final inspections are not silently mutated');
check('ensureChecklistItems hydrates from template',
  /function ensureChecklistItems[\s\S]{0,420}initItemsFromTemplate\(\)/.test(html),
  'must hydrate empty items via initItemsFromTemplate()');

// 2 — init repairs the loaded inspection
check('init calls ensureChecklistItems(inspection)',
  /ensureChecklistItems\(inspection\)/.test(html),
  'init must repair the loaded inspection before render');

// 3 — Unit-not-found must disable actions + offer recovery (no fake Save)
check('unit-not-found disables actions',
  /!currentUnit[\s\S]{0,500}_disableActionsForInitFailure\(\)/.test(html),
  'must disable Save/Sign when the unit is missing');
check('disable helper covers save+submit+sign',
  /_disableActionsForInitFailure[\s\S]{0,300}saveDraftBtn[\s\S]{0,120}submitBtn[\s\S]{0,120}signOffBtn/.test(html),
  'must disable saveDraftBtn + submitBtn + signOffBtn');
check('unit-not-found shows recovery UI',
  /!currentUnit[\s\S]{0,1600}location\.reload\(\)[\s\S]{0,300}index\.html/.test(html),
  'must offer Retry + Back to rooms');

// 4 — null guards so a failed load degrades gracefully (no uncaught throw)
check('saveDraft null-guards inspection',
  /async function saveDraft\(opts = \{\}\)[\s\S]{0,260}if \(!inspection\)/.test(html),
  'saveDraft must early-return when inspection is null');
check('renderChecklist null-guards inspection',
  /function renderChecklist\([\s\S]{0,220}!inspection \|\| !Array\.isArray\(inspection\.items\)/.test(html),
  'renderChecklist must guard a null/itemless inspection');

// 5 — checklist template (2026-06-17): enriched from the Anvinest After-Handover
// form (exterior §A, balcony, stairs) + retail storefront. Validate the template
// LOADS, has the new categories, and has NO duplicate item ids (a dupe id would
// corrupt per-item results/photos/pins which are keyed by id).
(function () {
  const vm = require('vm');
  const tplSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'checklist-template.js'), 'utf8');
  const ctx = {};
  vm.createContext(ctx);
  // Also eval ensureChecklistItems (from inspect.html) to exercise merge-on-load.
  const ensureSrc = (html.match(/function ensureChecklistItems\(insp\)\s*\{[\s\S]*?\n\}/) || [''])[0];
  vm.runInContext(tplSrc + '\n' + ensureSrc + '\n;this.__T = CHECKLIST_TEMPLATE; this.__init = initItemsFromTemplate; this.__ensure = ensureChecklistItems;', ctx);
  const T = ctx.__T, items = ctx.__init();
  const ids = items.map(i => i.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  const catIds = T.map(c => c.id);
  check('checklist template loads + no duplicate item ids', dupes.length === 0,
    'duplicate item ids would corrupt id-keyed results/photos/pins: ' + dupes.join(','));
  check('checklist template has new categories (exterior/storefront/balcony/stairs)',
    ['exterior', 'storefront', 'balcony', 'stairs'].every(c => catIds.includes(c)),
    'expected the Anvinest-form + retail categories');
  check('checklist template keeps existing item ids (s01-s04,e07,x06)',
    ['s01', 's02', 's03', 's04', 'e07', 'x06'].every(id => ids.includes(id)),
    'existing ids must not change — pins/defects/round-carry key on them');
  check('checklist template every item has id+name+category',
    items.every(i => i.id && i.name && i.category), 'malformed item');
  // merge-on-load: an OLD draft missing the new items gets them appended,
  // existing results are PRESERVED, it is idempotent, and final inspections are
  // never mutated. (The "empty exterior headers" fix.)
  if (typeof ctx.__ensure === 'function') {
    const oldDraft = { workflowStatus: 'draft', items: [
      { id: 's01', category: 'structure', name: 'x', result: 'fail', severity: 'major', photos: [{ photoId: 'p1' }] }
    ] };
    ctx.__ensure(oldDraft);
    const s01 = oldDraft.items.find(i => i.id === 's01');
    check('ensureChecklistItems merge-on-load appends missing items + preserves results',
      oldDraft.items.length === items.length && s01 && s01.result === 'fail' && s01.photos.length === 1
        && oldDraft.items.some(i => i.id === 'ext11'),
      'old draft must gain the new items without losing its existing result/photos');
    const len1 = oldDraft.items.length; ctx.__ensure(oldDraft);
    check('ensureChecklistItems merge is idempotent', oldDraft.items.length === len1, 'must not re-append');
    const signed = { workflowStatus: 'signed', items: [{ id: 's01', result: 'pass' }] };
    ctx.__ensure(signed);
    check('ensureChecklistItems does NOT mutate signed/submitted inspections', signed.items.length === 1,
      'final inspections must stay frozen');
  } else {
    check('ensureChecklistItems extracted for merge test', false, 'could not find ensureChecklistItems source');
  }
})();

// 6 — category tab FAIL state (2026-06-17): a category with any failing item
// must surface RED (tab-fail), never green (tab-done). Previously
// done===items.length counted all-fail as "done" → green/clean-looking.
check('buildCategoryTabs has fail-priority + .tab-fail css',
  /const hasFail = items\.some\(i => \(i\.result \|\| i\.status\) === 'fail'\)/.test(html)
    && /hasFail \? 'tab-fail' : done === items\.length \? 'tab-done'/.test(html)
    && /\.tab\.tab-fail\{color:#b91c1c/.test(html),
  'any failing item → tab-fail (red), not tab-done (green)');
(function () {
  // faithful replication of the exact in-code priority expression
  function cls(items) {
    var done = items.filter(i => i.result !== 'pending').length;
    var hasFail = items.some(i => (i.result || i.status) === 'fail');
    return items.length === 0 ? '' : hasFail ? 'tab-fail' : done === items.length ? 'tab-done' : done > 0 ? 'tab-partial' : '';
  }
  check('fail-priority: all-fail category → tab-fail (was tab-done bug)',
    cls([{ result: 'fail' }, { result: 'fail' }]) === 'tab-fail', 'all-fail must be red');
  check('fail-priority: mixed fail+pending → tab-fail', cls([{ result: 'fail' }, { result: 'pending' }]) === 'tab-fail');
  check('fail-priority: all-pass → tab-done (unchanged)', cls([{ result: 'pass' }, { result: 'pass' }]) === 'tab-done');
  check('fail-priority: some-pass+pending → tab-partial (unchanged)', cls([{ result: 'pass' }, { result: 'pending' }]) === 'tab-partial');
  check('fail-priority: empty category → no class (unchanged)', cls([]) === '');
})();

// 7 — brand SVG category icons (2026-06-17): replace emoji with a per-category
// tinted-tile inline-SVG (style 3). categoryIconTile() renders in the tab strip
// + section headers (HTML); the <select><option> dropdown stays TEXT (SVG can't
// render in an option).
(function () {
  const vm = require('vm');
  const tplSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'checklist-template.js'), 'utf8');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(tplSrc + '\n;this.__T = CHECKLIST_TEMPLATE; this.__tile = categoryIconTile; this.__ICONS = CATEGORY_ICONS;', ctx);
  const cats = ctx.__T.map(c => c.id).concat('__custom__');
  const tileRe = /^<span class="cat-tile" style="background:#[0-9A-Fa-f]{6}"><svg[\s\S]*<\/svg><\/span>$/;
  check('CATEGORY_ICONS + categoryIconTile defined for every category + custom',
    typeof ctx.__tile === 'function' && cats.every(id => tileRe.test(ctx.__tile(id))),
    'each category (and __custom__) must produce a tinted-tile SVG');
  check('categoryIconTile unknown id → empty (graceful)', ctx.__tile('nope') === '');
  check('no hardcoded #hex inside the svg paths (white stroke only on tile)',
    cats.every(id => !/stroke="#(?!fff)/.test(ctx.__ICONS[id].svg)), 'icons should be white-stroke on the colored tile');
})();
check('buildCategoryTabs renders the SVG tile (not emoji)',
  /onclick="switchCat\(\$\{jsArg\(cat\.id\)\}\)">\$\{categoryIconTile\(cat\.id\)\}/.test(html),
  'tab strip must use categoryIconTile(cat.id)');
check('section header renders the SVG tile',
  /check-head"><span>\$\{categoryIconTile\(cat\.id\)\}/.test(html),
  'category section header must use categoryIconTile');
check('custom-item <option> dropdown stays text (no icon HTML injected)',
  /<option value="\$\{c\.id\}">\$\{c\.name\}<\/option>/.test(html) && !/<option[^>]*>\$\{c\.icon/.test(html),
  'SVG/HTML cannot render inside <option> — keep it text-only');
check('.cat-tile css present', /\.cat-tile\{[^}]*background/.test(html) || /\.cat-tile\{/.test(html),
  'tinted-tile styling for the icon');

console.log('\n' + (fails ? ('checklist-render: ' + fails + ' FAILED') : 'checklist-render: all checks passed'));
process.exit(fails ? 1 : 0);
