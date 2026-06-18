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

console.log('\n' + (fails ? ('checklist-render: ' + fails + ' FAILED') : 'checklist-render: all checks passed'));
process.exit(fails ? 1 : 0);
