// u2b-clutter-20261118-checks.js — U2b "less clutter" round (18 Nov 2026):
// an outside review found the screens were busy because things were shown
// twice, not because of boxes. These checks keep each cut in place.
'use strict';
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const U2 = read('assets/css/u2.css');
const INSPECT = read('inspect.html');
const INDEX = read('index.html');

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name); } }

// 1. room-list status row hides once connected (inspect already did; index never set the class)
ok('room list: status row gets .connected when connected',
  /function updateStatusBar\(\)[\s\S]{0,400}getElementById\('statusBar'\)[\s\S]{0,60}classList\.toggle\('connected', !!connected\)/.test(INDEX));
ok('room list: connected text is plain Thai (no "Firebase" / emoji)',
  /if \(connected\) \{[\s\S]{0,120}text\.textContent = 'เชื่อมต่อแล้ว · บันทึกอัตโนมัติ';/.test(INDEX));

// 2. inspect page: one count per place
ok('category heading count is marked and hidden on phones',
  /<span class="ch-count">\$\{doneInCat\}\/\$\{allItems\.length\} ข้อ/.test(INSPECT) && /\.check-head \.ch-count\{display:none !important\}/.test(U2));
ok('"ยังไม่ตรวจ" chip hides when it equals "ทั้งหมด"',
  /k === 'pending' && counts\.pending === counts\.all/.test(INSPECT));

// 3. room list: no repeats
ok('rooms title line shows projects only (the "ทั้งหมด" chip already counts rooms)',
  /el\.textContent = allRooms\.length \? `\$\{projects\} โครงการ` : '';/.test(INDEX));
ok('room status words have no ✓ / ✗ glyph (the dot already shows it)',
  /pass:\s+\{ label: 'ผ่าน',/.test(INDEX) && /fail:\s+\{ label: 'ไม่ผ่าน',/.test(INDEX) && !/label: '(ไม่)?ผ่าน [✓✗]'/.test(INDEX));

// 4. failed item: the photo reminder lives inside the camera button
ok('photo reminder is inside the camera button, not a separate row',
  /<button type="button" class="btn-cam-big"[^>]*><svg class="ic"[^>]*>[\s\S]{0,200}?<\/svg> ถ่ายรูป\$\{noPhotoHint\}<\/button>/.test(INSPECT)
    && /<small class="photo-hint">แนะนำ · ผู้รับเหมาเห็นจุดในรายงาน<\/small>/.test(INSPECT)
    && !/<div class="photo-hint">/.test(INSPECT));

// 5. one icon family: outline SVG, no emoji / text glyphs on visible controls
const EMOJI = /[🔍💾❓📷✏️🗑🖨️📊📥⚡]/u;
const visibleControls = [
  [INDEX, /<button[^>]*id="btnHelp"[^>]*>[\s\S]*?<\/button>/],
  [INDEX, /<button[^>]*id="btnHelpRoom"[^>]*>[\s\S]*?<\/button>/],
  [INDEX, /<button type="button" class="room-menu-item" id="roomMenuEdit">[\s\S]*?<\/button>/],
  [INDEX, /<button type="button" class="room-menu-item danger" id="roomMenuDelete">[\s\S]*?<\/button>/],
  [INDEX, /<input class="form-input" id="searchInput"[^>]*>/],
  [INDEX, /<button type="button" class="filter-toggle"[^>]*>[\s\S]*?<\/button>/],
  [INSPECT, /<button[^>]*id="saveDraftBtn"[^>]*>[\s\S]*?<\/button>/],
  [INSPECT, /<button[^>]*id="btnHelp"[^>]*>[\s\S]*?<\/button>/],
  [INSPECT, /<button[^>]*id="backBtn"[^>]*>[\s\S]*?<\/button>/],
  [INSPECT, /<button[^>]*id="checklistSearchToggle"[^>]*>[\s\S]*?<\/button>/],
  [INSPECT, /<div class="header-overflow-menu"[\s\S]*?<\/div>/],
];
ok('visible controls use no emoji', visibleControls.every(([s, re]) => { const m = s.match(re); return m && !EMOJI.test(m[0]); }));
ok('back / chevrons / filter arrow are SVG, not text glyphs',
  /id="backBtn"[^>]*>\$\{|id="backBtn"[^>]*><svg class="ic"/.test(INSPECT)
    && !/<i>›<\/i>/.test(INDEX) && !/<\/span>›<\/button>/.test(INDEX) && !/ปี ▾/.test(INDEX));
ok('one icon class (.ic) styled once in u2.css', /\.ic\{width:1\.15em;height:1\.15em;fill:none;stroke:currentColor;stroke-width:2/.test(U2));
ok('search box shows an outline magnifier, not 🔍 in the placeholder',
  /placeholder="พิมพ์เลขห้อง หรือชื่อโครงการ"/.test(INDEX) && /#searchInput\{[^}]*background-image:url\("data:image\/svg\+xml/.test(U2));

// 6. save: a quiet state, Thai words, no English "Saving…/Draft"
ok('save button text goes through _setSaveBtn (Thai)',
  /function _setSaveBtn\(state\)/.test(INSPECT) && /กำลังบันทึก…/.test(INSPECT) && /บันทึกแล้ว/.test(INSPECT));
ok('saveDraft no longer writes English "Saving…" / "Draft" into the button',
  !/btn\.innerHTML = '💾<span class="btn-lbl"> (Saving…|Draft)<\/span>'/.test(INSPECT));
ok('save button is quiet on phones (muted, no border)', /#saveDraftBtn\{color:var\(--u2-muted\) !important;border-color:transparent !important/.test(U2));

// review round: save state is honest, camera row fits on 320 px
ok('an edit after saving resets the save button (not "saved" while unsaved)',
  /_editRevision\+\+;\r?\n\s+clearTimeout\(saveTimer\);\r?\n\s+_setSaveBtn\('idle'\);/.test(INSPECT));
ok('cloud sync failure resets the save button', /\.catch\(function\(e\) \{[\s\S]{0,400}_setSaveBtn\('idle'\);/.test(INSPECT));
ok('camera row wraps instead of pushing the gallery link off the card',
  /\.fail-photo-actions\{flex-wrap:wrap !important;row-gap:6px\}/.test(U2) && /\.fail-photo-actions \.btn-cam-big\{flex:1 1 auto !important;min-width:0 !important/.test(U2));
ok('camera button speaks "ถ่ายรูป"', /class="btn-cam-big" aria-label="ถ่ายรูป"/.test(INSPECT));

ok('save button says saved only if nothing changed during the save',
  /const _revAtSave = _editRevision;[\s\S]{0,200}saveInspection\(inspection, \{ localOnly: true \}\)[\s\S]{0,400}_setSaveBtn\(_revAtSave === _editRevision \? 'saved' : 'idle'\)/.test(INSPECT));
ok('room-list tour step points at a room row, not the continue card',
  /\{ sel:'\.room-card \.rc-go', title:'เริ่มตรวจ'/.test(INDEX));

console.log(`\n=== u2b-clutter-20261118: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
