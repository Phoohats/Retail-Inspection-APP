// xss-20261115-checks.js — stored-XSS fix (2026-11-15).
// Proves: (1) jsArg() round-trips any string into an inline handler without
// breaking out, (2) no page still pastes '${...}' into an on*="..." handler,
// (3) the inspect page swaps unsafe Firestore ids for safe ones before render,
// (4) the room list escapes user-typed text.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name); } }

// ── 1. helper round-trip ────────────────────────────────────────────────
const ctx = { window: {} }; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(read('src/ui/safe-html.js'), ctx);
const { escHtml, jsArg } = ctx.window;
ok('safe-html exports escHtml + jsArg', typeof escHtml === 'function' && typeof jsArg === 'function');

const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#96;/g, '`').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const PAYLOADS = [
  "x');window.__pwn=1;//",
  'a"><img src=x onerror="window.__pwn=2">',
  "</script><script>window.__pwn=3</script>",
  "\\'); window.__pwn=4; //",
  '`${window.__pwn=5}`',
  'ห้อง 12/3 "A" & \'B\'',
  ''
];
for (const p of PAYLOADS) {
  const attr = 'f(' + jsArg(p) + ')';
  ok('jsArg attribute has no raw quote/angle: ' + JSON.stringify(p).slice(0, 30), !/["'<>`]/.test(attr));
  // What the browser does: decode the attribute, then run it as JS.
  const sandbox = { got: undefined, window: { __pwn: 0 } };
  sandbox.f = v => { sandbox.got = v; };
  vm.createContext(sandbox);
  let threw = false;
  try { vm.runInContext(decode(attr), sandbox); } catch (e) { threw = true; }
  ok('jsArg round-trips exactly, nothing runs: ' + JSON.stringify(p).slice(0, 30), !threw && sandbox.got === p && sandbox.window.__pwn === 0);
  ok('escHtml leaves no markup: ' + JSON.stringify(p).slice(0, 30), !/[<>"'`]/.test(escHtml(p)));
}

// ── 2. no page pastes '${...}' / '\'' + x + '\'' into an inline handler ──
const PAGES = ['index.html', 'inspect.html', 'dashboard.html', 'defects.html', 'manager.html'];
for (const pg of PAGES) {
  const src = read(pg);
  ok(pg + ' loads safe-html.js before firebase config', src.indexOf('src/ui/safe-html.js') !== -1 && src.indexOf('src/ui/safe-html.js') < src.indexOf('src/config/firebase.js'));
}
const INSPECT = read('inspect.html');
const INDEX = read('index.html');
ok('inspect: photo URL goes into openLightbox via jsArg (template)', /onclick="openLightbox\(\$\{jsArg\(src\)\}/.test(INSPECT));
ok('inspect: photo URL goes into openLightbox via jsArg (instances)', /openLightbox\(' \+ jsArg\(src\)/.test(INSPECT));
ok('inspect: no escapeHtml(src) inside an onclick string', !/onclick="openLightbox\(\\?'[^"]*escapeHtml\(src\)/.test(INSPECT));
// U1.1: edit/delete moved into the ⋯ room menu; the card passes id + room
// number via jsArg and the menu only uses them as text / function args.
ok('index: ⋯ menu gets the room number via jsArg', /openRoomMenu\(\$\{jsArg\(r\.id\)\},\$\{jsArg\(r\.unitNumber\)\}\)/.test(INDEX));
ok('index: room menu sets its title with textContent (not innerHTML)', /getElementById\('roomMenuTitle'\)\.textContent = /.test(INDEX) && !/roomMenuTitle'\)\.innerHTML/.test(INDEX));
ok('index: room menu wires edit/delete with closures (no HTML strings)', /roomMenuDelete'\)\.onclick = function \(\) \{ closeRoomMenu\(\); confirmDeleteRoom\(id, unit\); \}/.test(INDEX));
ok('index: no raw ${r.unitNumber} left', !/\$\{r\.unitNumber\}/.test(INDEX));
ok('index: room card text escaped', /\$\{escHtml\(r\.unitNumber\)\}/.test(INDEX) && /\[r\.building, r\.type, r\.floor \? 'ชั้น ' \+ r\.floor : ''\]\.filter\(Boolean\)\.map\(escHtml\)/.test(INDEX) && /\$\{escHtml\(proj\)\}/.test(INDEX));
ok('index: no handler with quoted ${r.id}', !/on\w+="[^"]*'\$\{r\.id\}'/.test(INDEX));
ok('defects: no handler with quoted ${d.id}', !/on\w+="[^"]*'\$\{d\.id\}'/.test(read('defects.html')));
ok('manager: no handler with quoted ${insp.id}', !/on\w+="[^"]*'\$\{insp\.id\}'/.test(read('manager.html')));
ok('manager: unit label escaped in HTML', /\$\{escHtml\(unitLabel\(insp\)\)\}/.test(read('manager.html')));

// ── 3. inspect id guard ────────────────────────────────────────────────
const start = INSPECT.indexOf('const _SAFE_ID');
const end = INSPECT.indexOf('function renderPhotoGrid(item)');
ok('inspect: id guard present before renderPhotoGrid', start !== -1 && end > start);
const g = { console: { warn() {} } }; vm.createContext(g);
vm.runInContext(INSPECT.slice(start, end) + '\nthis._guardItemIds = _guardItemIds; this._safeId = _safeId;', g);
for (const id of ['s01', 'cust_1731650000000', 'photo_m1x2y3_ab12cd', 'preview_1731_ab1cd', 'f_abc.1']) {
  ok('legit id unchanged: ' + id, g._safeId(id) === id);
}
const evil = { id: 'a"><img src=x onerror=alert(1)>', photos: [{ photoId: "p');alert(1);//", itemId: 'x' }],
  instances: [{ id: "i');alert(1)//", photos: [{ photoId: '<svg onload=alert(1)>' }] }] };
g._guardItemIds(evil);
const allIds = [evil.id, evil.photos[0].photoId, evil.photos[0].itemId, evil.instances[0].id, evil.instances[0].photos[0].photoId];
ok('evil ids all replaced with safe ids', allIds.every(x => /^[A-Za-z0-9_.-]+$/.test(x)));
ok('photo.itemId follows the fixed item id', evil.photos[0].itemId === evil.id);
ok('replacement is stable across reloads', g._safeId('a"><img src=x onerror=alert(1)>') === evil.id);
ok('renderItem / renderPhotoGrid / instance grid all call the guard',
  /function renderItem\(item\) \{\s*_guardItemIds\(item\);/.test(INSPECT)
  && /function renderPhotoGrid\(item\) \{\s*_guardItemIds\(item\);/.test(INSPECT)
  && /function renderInstancePhotoGrid\(item, inst\) \{\s*_guardItemIds\(item\);/.test(INSPECT));

console.log(`\n=== xss-20261115: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
