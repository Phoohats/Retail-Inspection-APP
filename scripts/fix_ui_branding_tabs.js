'use strict';
// fix_ui_branding_tabs.js
// Fixes: (1) Ananda → Anvinest branding, (2) tab completion colours,
//         (3) cache-bust bump to v=20260508-ui-fix
// Run: node scripts/fix_ui_branding_tabs.js

const fs   = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

// ── helpers ──────────────────────────────────────────────────────────────────
function patch(fname, ...pairs) {
  const fpath = path.join(root, fname);
  if (!fs.existsSync(fpath)) { console.warn('SKIP (not found):', fname); return; }
  let src = fs.readFileSync(fpath, 'utf8');
  let changed = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    const [needle, replacement] = [pairs[i], pairs[i + 1]];
    if (src.includes(needle)) {
      src = src.split(needle).join(replacement);
      changed++;
    } else {
      console.warn(`  WARN: not found in ${fname}: ${needle.slice(0, 60)}`);
    }
  }
  fs.writeFileSync(fpath, src, 'utf8');
  console.log(`OK  ${fname}: ${changed} pair(s) applied`);
}

// ════════════════════════════════════════════════════════════════════
// 1. BRANDING  Ananda → Anvinest
// ════════════════════════════════════════════════════════════════════
const BRANDING = [
  ['Ananda Retail',                  'Anvinest Retail'],
  ['Ananda Development — Retail Inspection', 'Anvinest — Retail Inspection'],
  ['Ananda Development - Retail Inspection', 'Anvinest — Retail Inspection'],
  // Thai print header
  ['รายงานการตรวจรับมอบห้อง — Ananda Retail',
   'รายงานการตรวจรับมอบห้อง — Anvinest Retail']
];

['inspect.html', 'index.html', 'dashboard.html', 'defects.html'].forEach(f => {
  const fpath = path.join(root, f);
  if (!fs.existsSync(fpath)) return;
  let src = fs.readFileSync(fpath, 'utf8');
  let changed = 0;
  BRANDING.forEach(([from, to]) => {
    if (src.includes(from)) { src = src.split(from).join(to); changed++; }
  });
  fs.writeFileSync(fpath, src, 'utf8');
  console.log(`OK  ${f}: branding ${changed} pair(s)`);
});

// ════════════════════════════════════════════════════════════════════
// 2. TAB COMPLETION COLOURS — CSS rules + buildCategoryTabs JS
// ════════════════════════════════════════════════════════════════════

const INSPECT = path.join(root, 'inspect.html');
let src = fs.readFileSync(INSPECT, 'utf8');

// 2a — add CSS rules right after the existing .tab.active rule
const TAB_CSS_NEEDLE = '.tab.active{color:var(--blue);border-bottom-color:var(--blue)}';
const TAB_CSS_NEW = `.tab.active{color:var(--blue);border-bottom-color:var(--blue)}
/* Tab completion state colours */
.tab.tab-done{color:#15803d;background:#f0fdf4}
.tab.tab-done.active{border-bottom-color:#16a34a;color:#15803d}
.tab.tab-partial{color:#92400e;background:#fffbeb}
.tab.tab-partial.active{border-bottom-color:#f59e0b;color:#92400e}`;

if (!src.includes('.tab.tab-done')) {
  if (src.includes(TAB_CSS_NEEDLE)) {
    src = src.replace(TAB_CSS_NEEDLE, TAB_CSS_NEW);
    console.log('OK  inspect.html: tab completion CSS added');
  } else {
    console.warn('WARN: .tab.active CSS needle not found — CSS not injected');
  }
} else {
  console.log('--  inspect.html: tab completion CSS already present');
}

// 2b — update buildCategoryTabs to add completionClass
const BUILD_TABS_OLD = `    const done = items.filter(i => i.result !== 'pending').length;
    const active = cat.id === activeCatId ? 'active' : '';
    const customCount = items.filter(i => i.isCustom).length;
    const customMark = customCount ? \` +\${customCount} custom\` : '';
    return \`<button class="tab \${active}" onclick="switchCat('\${cat.id}')">\${cat.icon || ''} \${cat.name} \${done}/\${items.length}\${customMark}</button>\`;`;

const BUILD_TABS_NEW = `    const done = items.filter(i => i.result !== 'pending').length;
    const active = cat.id === activeCatId ? 'active' : '';
    const completionClass = items.length === 0 ? '' : done === items.length ? 'tab-done' : done > 0 ? 'tab-partial' : '';
    const customCount = items.filter(i => i.isCustom).length;
    const customMark = customCount ? \` +\${customCount} custom\` : '';
    return \`<button class="tab \${active} \${completionClass}" onclick="switchCat('\${cat.id}')">\${cat.icon || ''} \${cat.name} \${done}/\${items.length}\${customMark}</button>\`;`;

if (src.includes(BUILD_TABS_OLD)) {
  src = src.replace(BUILD_TABS_OLD, BUILD_TABS_NEW);
  console.log('OK  inspect.html: buildCategoryTabs updated with completionClass');
} else {
  console.warn('WARN: buildCategoryTabs snippet not found — tab JS not updated');
}

// 2c — also colour the Custom tab
const CUSTOM_TAB_OLD = `  const customTab = \`<button class="tab \${customActive}" onclick="switchCat('__custom__')">➕ Custom \${customDone}/\${customItems.length}</button>\`;`;
const CUSTOM_TAB_NEW = `  const customCompletion = customItems.length === 0 ? '' : customDone === customItems.length ? 'tab-done' : customDone > 0 ? 'tab-partial' : '';
  const customTab = \`<button class="tab \${customActive} \${customCompletion}" onclick="switchCat('__custom__')">➕ Custom \${customDone}/\${customItems.length}</button>\`;`;

if (src.includes(CUSTOM_TAB_OLD)) {
  src = src.replace(CUSTOM_TAB_OLD, CUSTOM_TAB_NEW);
  console.log('OK  inspect.html: custom tab completionClass added');
} else {
  console.warn('WARN: custom tab snippet not found');
}

fs.writeFileSync(INSPECT, src, 'utf8');

// ════════════════════════════════════════════════════════════════════
// 3. VERSION BUMP  → v=20260508-ui-fix
// ════════════════════════════════════════════════════════════════════
const NEW_VER  = 'v=20260508-ui-fix';
const OLD_VERS = ['v=20260508-photo-print-fix', 'v=20260507-sessionB', 'v=20260505-sign-commit'];
const VER_FILES = ['index.html','inspect.html','dashboard.html','defects.html','manager.html'];

VER_FILES.forEach(fname => {
  const fpath = path.join(root, fname);
  if (!fs.existsSync(fpath)) return;
  let s = fs.readFileSync(fpath, 'utf8');
  let n = 0;
  OLD_VERS.forEach(v => { while (s.includes(v)) { s = s.replace(v, NEW_VER); n++; } });
  if (n) { fs.writeFileSync(fpath, s, 'utf8'); console.log(`OK  ${fname}: version bump (${n})`); }
  else    { console.log(`--  ${fname}: already on ${NEW_VER}`); }
});

console.log('\nAll UI fixes applied.');
