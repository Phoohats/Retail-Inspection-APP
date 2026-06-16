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

console.log('\n' + (fails ? ('checklist-render: ' + fails + ' FAILED') : 'checklist-render: all checks passed'));
process.exit(fails ? 1 : 0);
