// plan-pin-u2c-20261118-checks.js — room-plan pinning fixes (18 Nov 2026), from
// an outside walk-through at 390 px: the pin popup title was squashed to 7 lines
// and the floor-name box was 26 px wide (components.css makes every .btn 100%
// wide under 480 px), the failed item kept saying "attach a plan above" after a
// plan was added, and the nudge sent people to scroll back to the top.
'use strict';
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const U2 = read('assets/css/u2.css');
const INSPECT = read('inspect.html');

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name); } }

ok('popup + floor list buttons keep their own width on phones (not 100%)',
  /#pinModal \.btn,#planFloorsList \.btn\{width:auto !important;/.test(U2)
    && /#planFloorsList \.form-input\{min-width:0 !important;flex:1 1 auto !important/.test(U2));
ok('adding a plan redraws the checklist (pin buttons appear at once)',
  /currentUnit\.planFloors = floors;\r?\n\s+renderPlanFloors\(\);\r?\n\s+if \(typeof renderChecklist === 'function'\) renderChecklist\(\);/.test(INSPECT));
ok('no plan yet: the failed item offers "attach plan" right there (opens the file picker)',
  /class="btn btn-sm btn-ghost pin-btn" onclick="document\.getElementById\(\\'addFloorFile\\'\)\.click\(\)">' \+ PIN_ICON \+ ' แนบแปลนห้อง/.test(INSPECT));
ok('pin button is an outline secondary button with an SVG pin (one primary per screen)',
  /class="btn btn-sm btn-ghost pin-btn" onclick="openPinModal\(/.test(INSPECT) && !/\(pin \? 'btn-ghost' : 'btn-primary'\)/.test(INSPECT)
    && /const PIN_ICON = '<svg class="ic"/.test(INSPECT));
ok('no 📍 emoji left in the pin rows', !/📍/.test(INSPECT.slice(INSPECT.indexOf('function _pinRow('), INSPECT.indexOf('function _pinRow(') + 2500)));
ok('plan texts readable on phones (13-15 px, muted colour, 44 px buttons)',
  /#planPinSection small\{font-size:13px !important;color:var\(--u2-muted\) !important\}/.test(U2)
    && /\.pin-btn,#addFloorBtn,#pinModal \.btn\{min-height:44px !important;font-size:15px !important/.test(U2)
    && /#pinStatus,#planFloorsMgr \.unit-meta\{font-size:14px !important/.test(U2));

console.log(`\n=== plan-pin-u2c-20261118: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
