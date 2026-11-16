// u2-20261117-checks.js — U2 "professional tool" look (17 Nov 2026) and the
// independent review's fixes: states the new CSS must keep, one primary
// button per screen, the status row, the name-tap for note/photo.
'use strict';
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const U2 = read('assets/css/u2.css');
const INSPECT = read('inspect.html');
const INDEX = read('index.html');

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name); } }

ok('u2.css is loaded LAST on both pages (after the page <style>)',
  ['index.html', 'inspect.html'].every(f => { const s = read(f); return s.indexOf('assets/css/u2.css') > s.lastIndexOf('</style>', s.indexOf('</head>')) && s.indexOf('assets/css/u2.css') < s.indexOf('</head>'); }));
ok('a failed item stays red when it is the current item', /\.item\.is-current:not\(\.fail\)\{background:var\(--u2-teal-soft\) !important\}/.test(U2) && !/\.item\.is-current\{background:/.test(U2));
ok('locked items look locked (bg + disabled answers dimmed)', /\.item\.item-locked\{background:var\(--u2-bg\) !important\}/.test(U2) && /\.status-btn:disabled:not\(\[class\*="active-"\]\)\{opacity:\.45/.test(U2));
ok('severity alert turns the outline red again', /\.sev-chips\.sev-missing\.sev-alert\{outline-color:var\(--u2-fail\) !important\}/.test(U2));
ok('one primary per phone screen (in-item "ไปข้อถัดไป" hidden on phones)', /\.btn-next-inline\{display:none !important\}/.test(U2));
ok('answer and severity segments are 44 px', /\.sev-chip\{min-height:44px !important\}/.test(U2));
ok('header subtitle only shows the project name', /\.header-title p:not\(\[data-project\]\)\{display:none !important\}/.test(U2) && /getElementById\('headerSub'\)\.dataset\.project = '1';/.test(INSPECT));
ok('status row hides when connected and nothing waits to sync', /sb\.classList\.toggle\('connected', !!window\._u2Connected && count === 0\)/.test(INSPECT) && /window\._u2Connected = !!connected;/.test(INSPECT) && /\.status-bar\.connected\{display:none !important\}/.test(U2));
ok('tap the item name to open note / photo; the per-row button only on the current item',
  /<div class="item-name"\$\{showMore \? ` role="button" tabindex="0" onclick="toggleItemDetail\('\$\{item\.id\}'\)"/.test(INSPECT) && /\.item:not\(\.is-current\) \.item-more\{display:none !important\}/.test(U2));
ok('closed side drawer casts no shadow on the white screens', /\.anv-drawer:not\(\.open\):not\(\.active\)\{box-shadow:none !important\}/.test(U2));
ok('bottom nav in Thai, no duplicate "เพิ่ม"', /<\/span>ภาพรวม/.test(INDEX) && /<\/span>ผู้จัดการ/.test(INDEX) && /\.bn-item\[onclick\*="openAddRoomModal"\]\{display:none !important\}/.test(U2));
ok('"ตรวจต่อ" prefers started rooms and hides while searching/filtering',
  /\(b\.latestInspectionId \? 1 : 0\) - \(a\.latestInspectionId \? 1 : 0\)/.test(INDEX) && /if \(!r \|\| searching\) \{ slot\.innerHTML = ''; return; \}/.test(INDEX));
ok('item name split keeps escaping', /function _itemNameHtml\(name\)[\s\S]{0,400}escapeHtml\(s\.slice\(0, i\)\)[\s\S]{0,80}escapeHtml\(s\.slice\(i \+ 3\)\)/.test(INSPECT));

console.log(`\n=== u2-20261117: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
