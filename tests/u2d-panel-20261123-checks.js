// u2d-panel-20261123-checks.js — fixes from the 5-user panel (23 Nov 2026):
// picked severity must be visible in sunlight, no English words on the
// inspector's screens, and the save state must stay on screen while scrolling.
'use strict';
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const U2 = read('assets/css/u2.css');
const INSPECT = read('inspect.html');

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name); } }

// 1. picked severity: solid dark chip, white text
ok('picked severity chip is solid dark with white text on phones',
  /\.sev-chip\.on\{background:var\(--u2-ink\) !important;color:#fff !important/.test(U2));

// 2. Thai words
ok('no "defect" in visible labels / placeholders',
  !/ปักตำแหน่ง defect|เก็บงาน defect|'อธิบาย defect/.test(INSPECT)
    && /ปักตำแหน่งจุดเสีย/.test(INSPECT) && /'อธิบายจุดเสีย \(ถ้ามี\)'/.test(INSPECT));
ok('bottom button starts as "บันทึก", not "Save"',
  /id="stickyPrimaryBtn" onclick="onStickyPrimary\(\)">บันทึก<\/button>/.test(INSPECT));
ok('no English "Loading..." in the header or status row',
  !/<p id="headerSub">Loading\.\.\.<\/p>/.test(INSPECT) && !/<span id="statusText">Loading\.\.\.<\/span>/.test(INSPECT));
ok('status row words are Thai', !/'Firebase connected'|'Local fallback mode'|บันทึกใน queue/.test(INSPECT));
ok('save states are Thai (no Unsaved changes / Saving... / Saved locally / Save failed)',
  !/'Unsaved changes'|'Saving\.\.\.'|'Saved locally|'Synced \(local|'Save failed'/.test(INSPECT));

// 3. save state above the bottom button
ok('a save line sits in the bottom bar, before the buttons',
  /<div class="save-note" id="saveNote" aria-live="polite" hidden><\/div>\s*<div class="sticky-actions">/.test(INSPECT));
ok('_saveNote writes both the status row and the bottom line',
  /function _saveNote\(text, tone\) \{[\s\S]{0,120}getElementById\('saveState'\)[\s\S]{0,120}getElementById\('saveNote'\)/.test(INSPECT));
ok('every saveState write goes through _saveNote', !/getElementById\('saveState'\)\.textContent =/.test(INSPECT));
ok('cloud failure says the data is on the phone and will be sent later',
  /_saveNote\('บันทึกในเครื่องแล้ว · จะส่งขึ้นระบบเองเมื่อมีเน็ต', 'warn'\)/.test(INSPECT));

ok('the empty save line stays hidden (its CSS display must not beat [hidden])',
  /\.save-note\[hidden\]\{display:none !important\}/.test(U2));

// review round (independent reviewer, 23 Nov)
const FSI = read('src/data/firestore-inspections.js');
ok('saveInspection reports "cloud" only from the real cloud-write path',
  (FSI.match(/opts\.onTarget\('cloud'\)/g) || []).length === 1
    && /_pruneStaleDraftQueue\(id, normalized\.draftRevision\);[\s\S]{0,300}opts\.onTarget\('cloud'\)[\s\S]{0,40}return normalized;/.test(FSI));
ok('the bottom line says "saved to the system" only when the cloud really has it',
  /let _savedTo = 'local';/.test(INSPECT)
    && /if \(_savedTo === 'cloud'\) _saveNote\('บันทึกขึ้นระบบแล้ว /.test(INSPECT)
    && !/^\s+_saveNote\('บันทึกขึ้นระบบแล้ว /m.test(INSPECT));
ok('a locked autosave tick retries instead of giving up', /if \(isLocked\(\)\) \{ saveTimer = setTimeout\(_autoSaveTick, 1500\); return; \}/.test(INSPECT));
ok('phones fetch the new files (cache key U2d or later, none of 20261118-u2c left)',
  /u2\.css\?v=2026\d{4}-u2[d-z]\b/.test(INSPECT) && !/20261118-u2c/.test(INSPECT) && !/20261118-u2c/.test(read('index.html')));
ok('page keeps room under the taller bottom bar on phones',
  /\.inspection-shell\{padding-bottom:calc\(156px \+ env\(safe-area-inset-bottom, 0px\)\) !important\}/.test(U2));
ok('firebase.js status text is Thai', !/"Firebase connected(?: - public link mode)?"/.test(read('src/config/firebase.js')));

console.log(`\n=== u2d-panel-20261123: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
