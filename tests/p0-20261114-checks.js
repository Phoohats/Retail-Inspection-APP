// P0 2026-11-14 — regression checks for the add-room, speed, severity, date
// and unlock fixes. Each check is written to FAIL on the code before the fix.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const roomModal = read('src/ui/room-modal.js');
const unitsSrc = read('src/data/firestore-units.js');
const fsSrc = read('src/data/firestore.js');
const authSrc = read('assets/js/anvinest-auth.js');
const fbCfg = read('src/config/firebase.js');
const inspect = read('inspect.html');
const indexHtml = read('index.html');
const dashboard = read('dashboard.html');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[pass] ' + name); }
  else { fails.push(name + (detail ? ': ' + detail : '')); console.error('[fail] ' + name + (detail ? ': ' + detail : '')); }
}

// Pull one top-level function's source out of a browser script.
function extractFn(src, name) {
  const start = src.search(new RegExp('(async\\s+)?function\\s+' + name + '\\s*\\('));
  if (start < 0) throw new Error('function not found: ' + name);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

(async () => {
  // ── 1. Add room: the permission-denied retry reuses the SAME unit id ──
  {
    const savedIds = [];
    let call = 0;
    const el = v => ({ value: v, focus() {}, classList: { add() {}, remove() {} }, addEventListener() {} });
    const fields = { fUnit: el('Test'), fProject: el('Q'), fBuilding: el(''), fFloor: el(''), fType: el('') };
    const btn = { disabled: false, textContent: '' };
    const ctx = {
      console, setTimeout: () => 0,
      window: { location: {} },
      document: {
        getElementById: id => fields[id] || el(''),
        querySelector: () => btn
      },
      allRooms: [], editingRoomId: null,
      populateProjectFilter() {}, populateYearFilter() {}, applyFilters() {}, closeRoomModal() {},
      toasts: [], showToast(m) { ctx.toasts.push(m); }
    };
    ctx.window.RetailData = {
      saveRoom: async room => {
        call++; savedIds.push(room.id);
        if (call === 1) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; }
        return { ...room };
      }
    };
    ctx.window.firebase = { auth: () => ({ currentUser: { getIdToken: async () => 't' } }) };
    ctx.firebase = ctx.window.firebase;
    vm.createContext(ctx);
    vm.runInContext('let _pendingNewRoomId = null;\n' + extractFn(roomModal, '_newRoomId') + '\n'
      + extractFn(roomModal, '_isPermissionDenied') + '\n' + extractFn(roomModal, 'saveRoomForm'), ctx);
    await vm.runInContext('saveRoomForm()', ctx);
    ok('add-room retry reuses one id (no duplicate unit)',
      savedIds.length === 2 && !!savedIds[0] && savedIds[0] === savedIds[1],
      'ids written: ' + JSON.stringify(savedIds));
    await vm.runInContext('saveRoomForm()', ctx);
    ok('a second Save tap in the same dialog reuses the id', savedIds[2] === savedIds[0], JSON.stringify(savedIds));
    ok('opening the dialog again starts a new id',
      /function openAddRoomModal\(\) \{\s*editingRoomId = null;\s*_pendingNewRoomId = null;/.test(roomModal));
  }

  // ── 2. saveUnit: a rejected project-index write does not fail the save ──
  {
    const writes = [];
    const ctx = {
      console: { log() {}, warn() {}, error() {} },
      USE_FIREBASE: true,
      COLLECTIONS: { UNITS: 'units' },
      LOCAL_KEYS: { UNITS: 'u' },
      db: { collection: c => ({ doc: id => ({ set: async d => { writes.push([c, id]); } }) }) },
      _queueWithTimeout: p => p,
      _ensureProject: async () => { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; },
      _normalizeUnit: u => u,
      _projectIdFromName: n => String(n || '').toLowerCase(),
      _serverOrIso: () => 'ts',
      _uid: p => p + '_x',
      _localGet: () => [], _localSet() {}, _upsertLocalProject() {},
    };
    vm.createContext(ctx);
    vm.runInContext(extractFn(unitsSrc, 'saveUnit'), ctx);
    let threw = null, res = null;
    try { res = await vm.runInContext("saveUnit({ id: 'unit_a', unitNumber: 'T', project: 'Q', organizationId: 'org_x' })", ctx); }
    catch (e) { threw = e; }
    ok('saveUnit succeeds when the project index is denied', !threw && res && res.id === 'unit_a' && writes.length === 1,
      threw ? 'threw ' + threw.code : 'writes=' + writes.length);
  }

  // ── 3. Token: one shared read; force only when claims missing or stale ──
  {
    const ctx = { window: {}, console, Date, Promise };
    vm.createContext(ctx);
    vm.runInContext(extractFn(fsSrc, '_anvTokenResult'), ctx);
    const mkUser = (uid, claims, ageMs) => {
      const u = { uid, calls: [], getIdTokenResult: async force => {
        u.calls.push(!!force);
        return { claims: force ? { organizationId: 'org_a', role: 'inspector' } : claims,
                 issuedAtTime: new Date(Date.now() - (force ? 0 : ageMs)).toUTCString() };
      } };
      return u;
    };
    const fresh = mkUser('u1', { organizationId: 'org_a', role: 'inspector' }, 60 * 1000);
    await Promise.all([ctx._anvTokenResult(fresh), ctx._anvTokenResult(fresh)]);
    ok('fresh token: one non-forced read shared by two callers', JSON.stringify(fresh.calls) === '[false]', JSON.stringify(fresh.calls));
    ctx.window.__anvTokenP = null;
    const noOrg = mkUser('u2', { role: 'inspector' }, 60 * 1000);
    const r2 = await ctx._anvTokenResult(noOrg);
    ok('missing org claim forces a refresh', JSON.stringify(noOrg.calls) === '[false,true]' && r2.claims.organizationId === 'org_a', JSON.stringify(noOrg.calls));
    ctx.window.__anvTokenP = null;
    const old = mkUser('u3', { organizationId: 'org_a', role: 'inspector' }, 11 * 60 * 1000);
    await ctx._anvTokenResult(old);
    ok('token older than 10 min forces a refresh', JSON.stringify(old.calls) === '[false,true]', JSON.stringify(old.calls));
  }
  {
    // sign-out must drop the shared read; a result without org must not stick
    const ctx = { window: {}, console, Date, Promise };
    vm.createContext(ctx);
    vm.runInContext(extractFn(fsSrc, '_anvTokenResult') + '\n' + extractFn(fsSrc, '_anvTokenInvalidate'), ctx);
    let n = 0;
    const u = { uid: 'same', getIdTokenResult: async () => ({ claims: { organizationId: 'o', role: 'r', v: ++n }, issuedAtTime: new Date().toUTCString() }) };
    const a = await ctx._anvTokenResult(u);
    ctx._anvTokenInvalidate();
    const b = await ctx._anvTokenResult(u);
    ok('invalidate gives a new read for the same uid', a.claims.v === 1 && b.claims.v === 2, a.claims.v + '/' + b.claims.v);
    ctx.window.__anvTokenP = null;
    const bare = { uid: 'x', getIdTokenResult: async () => ({ claims: {}, issuedAtTime: new Date().toUTCString() }) };
    await ctx._anvTokenResult(bare); await new Promise(r => setTimeout(r, 0));
    ok('result without org is not kept for the page', ctx.window.__anvTokenP === null);
    ctx.window.__anvTokenP = null;
    const offline = { uid: 'y', getIdTokenResult: async f => {
      if (f) throw new Error('offline');
      return { claims: { organizationId: 'o', role: 'r' }, issuedAtTime: new Date(Date.now() - 3600e3).toUTCString() };
    } };
    let off = null; try { off = await ctx._anvTokenResult(offline); } catch (_) {}
    ok('offline forced refresh falls back to the cached token', !!off && off.claims.organizationId === 'o');
  }
  ok('sign-out clears the shared token read', /if \(!user\) \{[\s\S]{0,400}__anvTokenInvalidate/.test(authSrc));
  ok('anvinest-auth uses the shared token read', /window\.__anvTokenResult\(user\)/.test(authSrc));
  ok('_refreshCurrentOrgId uses the shared token read', /await _anvTokenResult\(auth\.currentUser\)/.test(fsSrc));

  // ── 4. Device check cached 12 h, blocked result never cached ──
  ok('device check skipped when allowed in the last 12 h',
    /anv_device_ok_[\s\S]{0,300}12 \* 3600 \* 1000[\s\S]{0,60}hideWaitingBanner\(\); return;/.test(authSrc));
  ok('blocked device clears the cache',
    /data\.allowed === false\) \{\s*try \{ localStorage\.removeItem\(okKey\)/.test(authSrc));
  ok('bucket probe runs once per session', /anv_bucket_probe_done/.test(fbCfg));

  // ── 5. Severity is required on fail ──
  ok('fail no longer defaults severity to minor',
    /item\.severity = next === 'fail' \? \(item\.severity \|\| null\) : null;/.test(inspect)
      && !/item\.severity = next === 'fail' \? \(item\.severity \|\| 'minor'\)/.test(inspect));
  {
    // autosave normalizes items; it must NOT invent 'minor' (reviewer finding)
    const ctx = { _normalizePhoto: p => p, _normalizeInstance: i => i }; vm.createContext(ctx);
    vm.runInContext(extractFn(fsSrc, '_normalizeItem'), ctx);
    let sev;
    try { sev = vm.runInContext("_normalizeItem({ id: 'a', result: 'fail', severity: null }).severity", ctx); }
    catch (e) { sev = 'ERR ' + e.message; }
    ok('autosave keeps an unchosen severity empty', sev === null, String(sev));
  }
  // U1 2026-11-15 — the select became 3 chips; still nothing picked by default
  // and the group is flagged until the inspector chooses.
  ok('severity starts unchosen with a required prompt',
    /class="sev-chips \$\{!severity \? 'sev-missing' : ''\}"/.test(inspect)
      && /sev-chip\$\{severity === v \? ' on' : ''\}/.test(inspect)
      && /ยังไม่ได้เลือกความรุนแรง/.test(inspect));
  {
    const ctx = { inspection: { items: [
      { id: 'a', result: 'fail', severity: null },
      { id: 'b', result: 'fail', severity: 'major' },
      { id: 'c', result: 'pass', severity: null },
      { id: 'd', status: 'fail' }
    ] } };
    vm.createContext(ctx);
    vm.runInContext(extractFn(inspect, '_failItemsMissingSeverity'), ctx);
    const ids = vm.runInContext('_failItemsMissingSeverity().map(i => i.id).join(",")', ctx);
    ok('missing-severity finder', ids === 'a,d', ids);
  }
  ok('sign-off blocked while a fail item has no severity',
    /async function openSignOff\(\)[\s\S]{0,1500}_failItemsMissingSeverity\(\)[\s\S]{0,700}return showToast\('ยังเซ็นไม่ได้/.test(inspect));

  ok('Force Not Pass also requires severity on fail items',
    /async function confirmForceNotPass\(\)[\s\S]{0,500}_failItemsMissingSeverity\(\)[\s\S]{0,800}return showToast\('ยังปิดรอบไม่ได้/.test(inspect));
  ok('PDF prints "-" (not "minor") for an unchosen severity',
    !/severity \|\| \(r === 'fail' \? 'minor'/.test(read('src/print/pdfDocDef.js'))
      && !/inst\.severity \|\| 'minor'/.test(read('src/print/pdfDocDef.js')));

  // ── 6. Dates: Timestamps no longer become NaN / Invalid Date ──
  {
    const ctx = { window: {} };
    vm.createContext(ctx);
    vm.runInContext(extractFn(fsSrc, 'anvToDate'), ctx);
    const y = v => { const d = ctx.anvToDate(v); return d ? d.getUTCFullYear() : null; };
    const ts = { seconds: 1763078400, nanoseconds: 0 };               // 2025-11-14
    const fsTs = { toDate: () => new Date('2026-06-01T00:00:00Z') };
    ok('anvToDate reads {seconds}', y(ts) === 2025, String(y(ts)));
    ok('anvToDate reads {_seconds}', y({ _seconds: 1763078400 }) === 2025);
    ok('anvToDate reads Timestamp.toDate()', y(fsTs) === 2026);
    ok('anvToDate reads ISO string', y('2026-11-14T10:00:00Z') === 2026);
    ok('anvToDate returns null for junk', ctx.anvToDate('not a date') === null && ctx.anvToDate(null) === null && ctx.anvToDate({}) === null);
  }
  ok('year filter uses anvToDate', /function _roomYear[\s\S]{0,400}window\.anvToDate/.test(indexHtml));
  ok('dashboard recent list uses anvToDate', /window\.anvToDate\(insp\.updatedAt\)/.test(dashboard));
  ok('dashboard year filters use anvToDate',
    /function _yearOf\(\)[\s\S]{0,200}window\.anvToDate/.test(dashboard)
      && !/String\(new Date\(ts\)\.getFullYear\(\)\)/.test(dashboard));
  ok('inspect redraws buttons when the role arrives',
    /addEventListener\('anv:auth-changed'[\s\S]{0,160}updateProgress\(\)/.test(inspect));

  // ── 7. Unlock: no shared credential in page source; role-gated ──
  ok('no unlock username/hash in inspect.html', !/UNLOCK_EDIT_HASH|UNLOCK_EDIT_USER|Phoohats|unlockPassword/.test(inspect));
  {
    const ctx = { window: {} };
    vm.createContext(ctx);
    vm.runInContext(extractFn(inspect, 'canUnlockEdit'), ctx);
    const can = a => { ctx.window.__anvAuth = a; return ctx.canUnlockEdit(); };
    ok('unlock allowed: admin, manager, developer',
      can({ user: {}, role: 'admin' }) && can({ user: {}, role: 'manager' }) && can({ user: {}, role: 'developer', developer: true }));
    ok('unlock refused: inspector, signed-out', !can({ user: {}, role: 'inspector' }) && !can(null) && !can({ role: 'admin' }));
  }

  // ── 8. Tour no longer auto-starts ──
  ok('no auto-start tour on index/inspect', !/AnvTour\.startOnce\(/.test(indexHtml) && !/AnvTour\.startOnce\(/.test(inspect));

  console.log('\n=== p0-20261114: ' + pass + ' passed, ' + fails.length + ' failed ===');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
