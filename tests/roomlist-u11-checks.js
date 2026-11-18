// roomlist-u11-checks.js — U1.1 room list (2026-11-15, age-group panel + UX
// review: "the first screen shows no room", "searched and saw only numbers
// change", "no match says ยังไม่มีห้อง"). Runs the real index.html functions in
// a vm with a tiny DOM stand-in.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const INDEX = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

let pass = 0; const fails = [];
function ok(name, cond, info) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name + (info ? ' :: ' + info : '')); } }

function extractFn(src, name) {
  const re = new RegExp('function ' + name + '\\s*\\(');
  const m = re.exec(src); if (!m) throw new Error('missing ' + name);
  let i = src.indexOf('{', m.index), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(m.index, j + 1); }
  }
  throw new Error('unbalanced ' + name);
}

function makeCtx(rooms) {
  const els = {};
  const el = id => els[id] || (els[id] = { id, value: '', innerHTML: '', textContent: '', classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); }, toggle(c, on) { (on === undefined ? !this._s.has(c) : on) ? this._s.add(c) : this._s.delete(c); } }, setAttribute(k, v) { this[k] = v; }, focus() { ctx.focused = id; }, remove() { ctx.log.push('banner-removed'); } });
  const ctx = { console, Set, Object, String, Array, Math, Date, window: {}, els, document: { getElementById: el, querySelector: () => null, activeElement: null }, allRooms: rooms,
    location: { search: '', pathname: '/index.html' }, history: { replaceState() { ctx.log.push('url-cleared'); } },
    renderKPI() {}, _bootReady() {}, _roomYear: () => '2026', editRoom: id => ctx.log.push('edit:' + id), confirmDeleteRoom: (id, u) => ctx.log.push('del:' + id + ':' + u), log: [] };
  const w = {}; vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src/ui/safe-html.js'), 'utf8'), vm.createContext({ window: w }));
  ctx.jsArg = w.jsArg; ctx.escHtml = w.escHtml;
  vm.createContext(ctx);
  const fns = ['applyFilters', '_chipMatch', 'renderStatusChips', 'setStatusChip', 'renderRoomsSub', 'toggleMoreFilters', 'openRoomMenu', 'closeRoomMenu', 'renderRooms', 'roomCard', 'clearFilters', '_dropUrlFilter', 'renderContinue'];
  vm.runInContext('var _chipStatus = ""; var _roomMenuOpener = null;\n' + fns.map(n => extractFn(INDEX, n)).join('\n'), ctx);
  return ctx;
}
const mk = (id, u, p, st) => ({ id, unitNumber: u, project: p, status: st, building: 'A', type: 'Condo', floor: '10' });
const rooms = [mk('r1', 'A-101', 'Sukhumvit 33', 'pass'), mk('r2', 'A-102', 'Sukhumvit 33', 'pending'), mk('r3', 'A-103', 'Sukhumvit 33', 'fail'),
  mk('r4', 'C-305', 'Rama 9', 'conditional_pass'), mk('r5', 'C-306', 'Rama 9', 'pending')];

{
  const ctx = makeCtx(rooms);
  vm.runInContext('applyFilters()', ctx);
  const chips = ctx.els.statusChips.innerHTML;
  ok('chips show counts: ทั้งหมด 5 · รอตรวจ 2 · ไม่ผ่าน 1 · ผ่าน 2 (conditional counts as ผ่าน)',
    /ทั้งหมด <b>5<\/b>/.test(chips) && /รอตรวจ <b>2<\/b>/.test(chips) && /ไม่ผ่าน <b>1<\/b>/.test(chips) && /ผ่าน <b>2<\/b>/.test(chips), chips);
  ok('title line says how many projects (rooms are counted on the chip)', ctx.els.roomsSub.textContent === '2 โครงการ', ctx.els.roomsSub.textContent);
  vm.runInContext("setStatusChip('pending')", ctx);
  const list = ctx.els.roomContainer.innerHTML;
  ok('tapping "รอตรวจ" lists only the pending rooms', /A-102/.test(list) && /C-306/.test(list) && !/A-101/.test(list) && !/A-103/.test(list));
  ok('other chips keep their counts while one is picked', /ไม่ผ่าน <b>1<\/b>/.test(ctx.els.statusChips.innerHTML) && /aria-pressed="true"[^>]*>รอตรวจ/.test(ctx.els.statusChips.innerHTML));
  ctx.els.searchInput.value = 'zzz';
  vm.runInContext("setStatusChip('')", ctx);
  ok('no match says "ไม่พบห้องที่ตรงกับคำค้น" with a clear button (not "ยังไม่มีห้อง")',
    /ไม่พบห้องที่ตรงกับคำค้น/.test(ctx.els.roomContainer.innerHTML) && /clearFilters\(\)/.test(ctx.els.roomContainer.innerHTML) && !/ยังไม่มีห้อง/.test(ctx.els.roomContainer.innerHTML));
  ok('zero chips are hidden (owner rule), ทั้งหมด stays', /ทั้งหมด <b>0<\/b>/.test(ctx.els.statusChips.innerHTML) && !/รอตรวจ/.test(ctx.els.statusChips.innerHTML));
  vm.runInContext('clearFilters()', ctx);
  ok('clear resets search and chips', ctx.els.searchInput.value === '' && /ทั้งหมด <b>5<\/b>/.test(ctx.els.statusChips.innerHTML));
}
{
  const ctx = makeCtx([]);
  vm.runInContext('applyFilters()', ctx);
  ok('no rooms at all still says "ยังไม่มีห้อง"', /ยังไม่มีห้อง/.test(ctx.els.roomContainer.innerHTML));
}
{
  const evil = `x');window.__pwn=1;//"><img src=x onerror=alert(1)>`;
  const ctx = makeCtx([Object.assign(mk('r9', evil, 'P', 'pending'), { building: evil, type: evil, floor: evil })]);
  vm.runInContext('applyFilters()', ctx);
  const card = ctx.els.roomContainer.innerHTML;
  ok('card: one "ตรวจ ›" button + the card itself open the room; edit/delete are in ⋯',
    (card.match(/openInspection\(/g) || []).length === 2 && /class="rc-more"/.test(card) && !/editRoom\(|confirmDeleteRoom\(/.test(card));
  ok('card text and aria-label are escaped', !/<img src=x/.test(card));
  vm.runInContext(`openRoomMenu('r9', ${JSON.stringify(evil)})`, ctx);
  ok('⋯ menu opens with the room number as plain text', ctx.els.roomMenu.classList.contains('active') && ctx.els.roomMenuTitle.textContent === 'ห้อง ' + evil);
  ctx.els.roomMenuDelete.onclick();
  ok('menu delete goes to the existing confirm (with the exact room number) and closes the menu',
    ctx.log.includes('del:r9:' + evil) && !ctx.els.roomMenu.classList.contains('active'));
  vm.runInContext(`openRoomMenu('r9', 'A')`, ctx); ctx.els.roomMenuEdit.onclick();
  ok('menu edit opens the existing edit form', ctx.log.includes('edit:r9'));
}

// U1.1 review fixes
{
  const ctx = makeCtx(rooms);
  // Dashboard link ?filter=fail: init sets the dropdown AND the chip
  ctx.document.getElementById('filterStatus').value = 'fail';
  vm.runInContext("_chipStatus = 'fail'; applyFilters()", ctx);
  ok('Dashboard ?filter=fail: the lit chip is "ไม่ผ่าน" and the list shows only failed rooms',
    /aria-pressed="true"[^>]*>ไม่ผ่าน/.test(ctx.els.statusChips.innerHTML) && /A-103/.test(ctx.els.roomContainer.innerHTML) && !/A-102/.test(ctx.els.roomContainer.innerHTML));
  ctx.els.filterStatus.value = 'conditional_pass';
  vm.runInContext("_chipStatus = ''; applyFilters()", ctx);
  ok('a dropdown-only status (ผ่านมีเงื่อนไข) lights no chip, so "ทั้งหมด" never claims all rooms',
    !/aria-pressed="true"/.test(ctx.els.statusChips.innerHTML) && /C-305/.test(ctx.els.roomContainer.innerHTML) && !/A-101/.test(ctx.els.roomContainer.innerHTML));
  ctx.location.search = '?filter=conditional_pass';
  vm.runInContext('clearFilters()', ctx);
  ok('clear also drops the Dashboard banner and the ?filter= in the address', ctx.log.includes('url-cleared') && ctx.els.filterStatus.value === '');
  const card = vm.runInContext("roomCard({ id: 'r4', unitNumber: 'C-305', status: 'conditional_pass' })", ctx);
  ok('a "ผ่านมีเงื่อนไข" room says so on its card (it said "รอตรวจ")', /ผ่านมีเงื่อนไข/.test(card) && !/รอตรวจ/.test(card));
  vm.runInContext('applyFilters()', ctx);
  ok('project line counts ผ่านมีเงื่อนไข as passed (Rama 9: 1 ผ่าน / 0 ไม่ผ่าน / 1 รอ)',
    /1 ผ่าน \/ 0 ไม่ผ่าน \/ 1 รอ/.test(ctx.els.roomContainer.innerHTML), ctx.els.roomContainer.innerHTML.match(/\d+ ผ่าน[^<]*/g));
  vm.runInContext("openRoomMenu('r1', 'A-101')", ctx);
  ok('⋯ menu moves focus into the menu', ctx.focused === 'roomMenuEdit');
}
ok('⋯ menu closes on Escape', /e\.key === 'Escape'[\s\S]{0,120}closeRoomMenu\(\)/.test(INDEX));

// CSS / markup the panel asked for (phone)
ok('search sits above the status chips and the room list', INDEX.indexOf('id="searchInput"') < INDEX.indexOf('id="statusChips"') && INDEX.indexOf('id="statusChips"') < INDEX.indexOf('id="roomContainer"'));
ok('phone hides the 4 KPI boxes and the Dashboard header button (it is in the bottom nav)', /\.kpi-grid \{ display: none !important; \}/.test(INDEX) && /#dashBtn \{ display: none !important; \}/.test(INDEX));
ok('phone: brand line no longer floats over the bottom nav', /\.pi-powered-by \{ position: static !important;/.test(INDEX));
ok('tour still finds the "ตรวจ" button', /sel:'button\[onclick\^="openInspection"\]'/.test(INDEX) && /class="btn btn-outline btn-sm rc-go" aria-label="[^"]*" onclick="openInspection\(/.test(INDEX));

// U2 2026-11-17 — one focal "ตรวจต่อ" card (the pending room touched last)
{
  const ctx = makeCtx([
    Object.assign(mk('r1', 'A-101', 'S33', 'pass'), { updatedAt: '2026-11-16T10:00:00Z' }),
    Object.assign(mk('r2', 'A-102', 'S33', 'pending'), { updatedAt: '2026-11-17T08:00:00Z' }),
    Object.assign(mk('r3', 'A-104', 'S33', 'pending'), { updatedAt: '2026-11-10T08:00:00Z' })
  ]);
  vm.runInContext('applyFilters()', ctx);
  const slot = ctx.els.continueSlot.innerHTML;
  ok('"ตรวจต่อ" opens the pending room touched most recently', /ตรวจต่อ A-102/.test(slot) && /openInspection\(&quot;r2&quot;\)/.test(slot), slot);
  const ctx2 = makeCtx([mk('r1', 'A-101', 'S33', 'pass')]);
  vm.runInContext('applyFilters()', ctx2);
  ok('no pending room → no "ตรวจต่อ" card', ctx2.els.continueSlot.innerHTML === '');
  const evil = `x');alert(1)//"><img src=x>`;
  const ctx3 = makeCtx([Object.assign(mk('r9', evil, evil, 'pending'), { building: evil })]);
  vm.runInContext('applyFilters()', ctx3);
  ok('"ตรวจต่อ" card escapes room text', !/<img src=x/.test(ctx3.els.continueSlot.innerHTML));
}

// U1.2 2026-11-15 — owner's iPhone round
{
  const ctx = makeCtx([mk('r1', 'A-101', 'S', 'pass')]);
  vm.runInContext('applyFilters()', ctx);
  const row = ctx.els.roomContainer.innerHTML;
  ok('row: status pill and "building · type · ชั้น" share one line under the room number',
    /<div class="room-meta"><span class="badge badge-pass">ผ่าน<\/span><span class="room-project">A · Condo · ชั้น 10<\/span><\/div>/.test(row), row);
  ok('row: the edit/delete button says "แก้ไข" (a bare ⋯ was not found on the iPhone)', /class="rc-more"[^>]*>แก้ไข\/ลบ<\/button>/.test(row));
  ok('phone list has no coloured side stripe (status is the pill)', /\.room-card \{[^}]*border: 0 !important;/.test(INDEX));
}
{
  const INSPECT = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
  const BASE = fs.readFileSync(path.join(__dirname, '..', 'assets/css/base.css'), 'utf8');
  ok('tabs stick on every iOS: no overflow-x on html (body keeps hidden → goes to the viewport)',
    /html \{ overflow-x: visible; \}\s*body \{ overflow-x: hidden; \}/.test(INSPECT) && !/html, body \{ overflow-x/.test(INSPECT)
      && !/html \{[^}]*overflow-x: hidden/.test(BASE));
  ok('room row details stay on one line (ellipsis), floor 0 is kept',
    /\.room-project \{ flex: 1 1 0; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/.test(INDEX) && /const hasFloor = r\.floor !== undefined && r\.floor !== null && r\.floor !== '';/.test(INDEX));
  ok('inspect phone: "ข้อถัดไป" is the one full-width button (print moved to the ⋯ menu)',
    /\.sticky-print-btn\{display:none !important\}/.test(INSPECT) && /function _keepItemInView[\s\S]{0,700}querySelector\('\.sticky-bar'\)/.test(INSPECT) && /#stickyPrimaryBtn\{width:100% !important;min-height:56px/.test(INSPECT)
      && /closeHeaderOverflow\(\);printOrShare\(\)/.test(INSPECT));
  const BADGE = fs.readFileSync(path.join(__dirname, '..', 'src/ui/preview-badge.js'), 'utf8');
  const run = (host, ua) => {
    const body = { first: null, insertBefore(el) { this.first = el; } };
    const doc = { readyState: 'complete', body, getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }), addEventListener() {} };
    const c = { location: { hostname: host }, navigator: { userAgent: ua }, document: doc, window: {} };
    c.window = c; vm.createContext(c); vm.runInContext(BADGE, c); return body.first;
  };
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 Line/14.0.0';
  const b = run('retail-inspection-app-9783d--u1-preview-87hzd0dt.web.app', iphone);
  ok('test link shows the build, iOS version and LINE', b && b.textContent === 'ลิงก์ทดลอง U2c · iOS 15.7 · ใน LINE', b && b.textContent);
  ok('on the inspect page the band MEASURES whether the tabs stay on top after scrolling',
    /getElementById\('catTabs'\)/.test(BADGE) && /r\.top <= 2 && r\.bottom > 0 \? 'ได้ ✓' : 'ไม่ได้ ✗'/.test(BADGE));
  ok('the live site never shows the test band', run('retail-inspection-app-9783d.web.app', iphone) === null && run('retail-inspection-app-9783d.firebaseapp.com', iphone) === null);
  ok('a Thai custom domain (punycode xn--) never shows the test band', run('xn--12c1bik6bbd8ab6hd1b5jc6jta.com', iphone) === null);
  ['index.html', 'inspect.html', 'dashboard.html', 'defects.html', 'manager.html'].forEach(pg =>
    ok(pg + ' loads preview-badge.js', fs.readFileSync(path.join(__dirname, '..', pg), 'utf8').includes('src/ui/preview-badge.js')));
}
console.log(`\n=== roomlist-u11/u12: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
