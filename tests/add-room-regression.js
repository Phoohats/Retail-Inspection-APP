const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// 2026-05-28 — Add Room modal handlers extracted to src/ui/room-modal.js.
// Concatenate index.html + room-modal.js so existing string-presence checks
// still verify the same invariant regardless of which file the code lives in.
// Mirrors the multi-file pattern from commit a644e74 (legacyBrowserPrint split).
const roomModal = fs.readFileSync(path.join(root, 'src/ui/room-modal.js'), 'utf8');
const ui = indexHtml + '\n' + roomModal;
// 2026-05-19 Phase 2 split: concatenate all 5 firestore modules
const dataLayer = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => fs.readFileSync(path.join(root, 'src/data/' + f), 'utf8'))
  .join('\n\n');
const firebaseCfg = fs.readFileSync(path.join(root, 'src/config/firebase.js'), 'utf8');
const storageSrc = fs.readFileSync(path.join(root, 'src/data/storage.js'), 'utf8');
const failures = [];

function assert(name, condition, detail) {
  if (condition) {
    console.log(`[pass] ${name}`);
  } else {
    failures.push(`${name}: ${detail}`);
    console.error(`[fail] ${name}: ${detail}`);
  }
}

// Existence checks: search across index.html + src/ui/room-modal.js.
assert('Add room modal opener exists', ui.includes('function openAddRoomModal()'), 'openAddRoomModal missing');
// onclick attribute MUST stay in index.html (HTML, not JS).
assert('Room modal save button calls UI form handler', indexHtml.includes('onclick="saveRoomForm()"'), 'modal save should call saveRoomForm');
// Shadow guard: UI must not define async function saveRoom (would shadow data layer).
assert('UI does not shadow data-layer saveRoom', !ui.includes('async function saveRoom()'), 'index.html / room-modal.js must not define async function saveRoom');
assert('UI form handler exists', ui.includes('async function saveRoomForm()'), 'saveRoomForm missing');
assert('UI form handler calls data-layer namespace', ui.includes('window.RetailData.saveRoom(room)'), 'saveRoomForm should call window.RetailData.saveRoom');
// 2026-06-16 — permission-denied on a unit create is almost always a stale/
// expired ID token. saveRoomForm must force getIdToken(true) + retry once, then
// fall back to an actionable Sign-out/in message instead of the raw Firestore
// "Missing or insufficient permissions" string.
assert('saveRoomForm self-heals a stale token on permission-denied (refresh + retry once)',
  /function _isPermissionDenied/.test(roomModal)
    && /_isPermissionDenied\(e\)[\s\S]{0,260}getIdToken\(true\)[\s\S]{0,80}persist\(\)/.test(roomModal),
  'saveRoomForm must detect permission-denied, getIdToken(true), and retry persist() once');
assert('saveRoomForm shows an actionable session message (not the raw Firestore error)',
  /_isPermissionDenied\(e\)[\s\S]{0,160}Sign out/.test(roomModal),
  'on a still-denied save, surface a Sign out -> Sign in guidance message');
assert('index.html loads the room-modal script', /<script src="src\/ui\/room-modal\.js/.test(indexHtml), 'index.html must include <script src="src/ui/room-modal.js"> to wire the extracted handlers');
assert('Data layer exposes stable RetailData namespace', dataLayer.includes('window.RetailData = Object.freeze'), 'RetailData namespace missing');
assert('RetailData includes saveRoom alias', dataLayer.includes('saveRoom,') && dataLayer.includes('deleteRoom,'), 'RetailData should expose compatibility aliases');

// 2026-05-31 — Silent-localStorage-fallback honesty fix.
// saveUnit must RETHROW a rejected write (e.g. permission-denied) instead of
// silently writing to localStorage, which created a phantom unit the cloud
// never had → inspect.html "Unit not found" with a fake-success Save.
// Only a genuine timeout (offline) may degrade to a local draft.
assert('saveUnit distinguishes timeout from rejection',
  dataLayer.includes("e.code !== 'firestore/timeout'"),
  'saveUnit catch must branch on e.code !== firestore/timeout');
assert('saveUnit rethrows rejected writes (no silent local fallback)',
  /e\.code !== ['"]firestore\/timeout['"][\s\S]{0,200}throw e/.test(dataLayer),
  'saveUnit must throw e on non-timeout failures so the UI surfaces permission-denied');
// The caller already turns a thrown write into a visible error + button reset
// and does NOT navigate to a non-existent unit.
assert('saveRoomForm surfaces save errors to the user',
  // The catch may first try a token-refresh retry (2026-06-16), so allow the
  // permission-denied self-heal block between `catch (e) {` and the toast.
  /catch \(e\)\s*\{[\s\S]{0,600}showToast\(['"]❌ บันทึกไม่สำเร็จ/.test(ui),
  'saveRoomForm must show an error toast when saveRoom throws');

// 2026-05-31 — public-link-user identity leftover fix.
// _currentUid() must return the real Firebase uid for a signed-in user, so the
// normalized createdBy matches request.auth.uid and the units-create rule
// (createdBy == callerUid()) accepts it. PUBLIC_USER_ID is only a no-auth
// fallback and must be checked AFTER auth.currentUser.
assert('_currentUid prefers auth.currentUser over PUBLIC_USER_ID',
  /function _currentUid\(\)[\s\S]{0,800}?auth\.currentUser[\s\S]{0,400}?PUBLIC_USER_ID/.test(dataLayer),
  '_currentUid must check auth.currentUser BEFORE falling back to PUBLIC_USER_ID');
assert('_currentUid no longer returns PUBLIC_USER_ID first',
  !/function _currentUid\(\)\s*\{\s*if \(typeof PUBLIC_USER_ID/.test(dataLayer),
  '_currentUid must not short-circuit to PUBLIC_USER_ID before auth');
assert('storage addedBy prefers auth uid over PUBLIC_USER_ID',
  /addedBy = \(auth && auth\.currentUser/.test(storageSrc),
  '_photoPayload addedBy must use the real auth uid first');
assert('PUBLIC_LINK_MODE retired (app is auth/multi-tenant)',
  /const PUBLIC_LINK_MODE = false/.test(firebaseCfg),
  'PUBLIC_LINK_MODE must be false — the public-link identity caused the createdBy mismatch');

// 2026-06-02 — room-card open: single navigation path + pass inspectionId.
// Card body and the "ตรวจ" button both call openInspection(id) -> buildInspectUrl,
// so they are identical (empirically proven by dev/cardtap-proof-playwright.js).
// buildInspectUrl passes the unit's latestInspectionId so inspect.html opens the
// exact inspection (getInspectionById) instead of guessing the latest.
assert('buildInspectUrl helper exists', /function buildInspectUrl\s*\(/.test(indexHtml), 'helper missing');
assert('openInspection routes through buildInspectUrl',
  /function openInspection[\s\S]{0,260}buildInspectUrl\(/.test(indexHtml),
  'openInspection must build the URL via buildInspectUrl');
assert('card body and ตรวจ button both call openInspection (single path)',
  // 2026-11-15 security fix: the id is passed as ${jsArg(r.id)} (safe JS literal).
  (indexHtml.match(/onclick="openInspection\(\$\{jsArg\(r\.id\)\}\)"/g) || []).length >= 2,
  'both the card div and the ตรวจ button must call openInspection(${r.id})');
// Behavioral: extract buildInspectUrl from index.html and exercise it.
(function () {
  const m = indexHtml.match(/function buildInspectUrl\s*\([\s\S]*?\n\}/);
  if (!m) { assert('buildInspectUrl extractable for behavioral test', false, 'could not extract'); return; }
  // eslint-disable-next-line no-new-func
  const fn = new Function(m[0] + '\nreturn buildInspectUrl;')();
  const noInsp = fn({ id: 'unit_abc' });
  const withInsp = fn({ id: 'unit_abc', latestInspectionId: 'insp_9' });
  const special = fn({ id: 'unit a&b' });
  assert('URL has roomId only when no latestInspectionId', noInsp === 'inspect.html?roomId=unit_abc', noInsp);
  assert('URL includes inspectionId when latestInspectionId exists',
    withInsp === 'inspect.html?roomId=unit_abc&inspectionId=insp_9', withInsp);
  assert('ids are encodeURIComponent-safe', special === 'inspect.html?roomId=unit%20a%26b', special);
  assert('null unit degrades safely', fn(null) === 'inspect.html' && fn({}) === 'inspect.html');
})();

// 2026-06-21 — _ensureProject organizationId fix.
// Brand-new trial tenants have no project docs in Firestore. _ensureProject()
// does ref.get() to check existence → Firestore rule `sameOrg(resource.data)`
// where resource==null → CEL null-pointer → DENIED before the write runs.
// Fix A (rules): `resource == null ||` guard on the project read rule.
// Fix B (client): the project set() payload must include organizationId so
//   `creatingInOwnOrg()` passes (request.resource.data.organizationId == callerOrg()).
// Without B, even with A fixed, the create would still fail.
const firestoreCoreSrc = fs.readFileSync(path.join(root, 'src/data/firestore.js'), 'utf8');
assert('_ensureProject includes organizationId in the set() payload (trial org fix)',
  /_ensureProject[\s\S]{0,600}organizationId:\s*_currentOrgId\(\)/.test(firestoreCoreSrc),
  '_ensureProject must stamp organizationId so Firestore creatingInOwnOrg() passes for brand-new tenants');

// 2026-06-23 — saveUnit organizationId cold-cache priming fix.
// On a cold cache (fresh sign-in / account switch / hard reload before any
// read primed localStorage) the sync _currentOrgId() returns '' (the compat
// SDK exposes no sync claims/customAttributes), so _normalizeUnit stamps
// organizationId:'' → rules creatingInOwnOrg() ('' != callerOrg) rejects the
// create with permission-denied. saveRoomForm's getIdToken(true) retry can't
// heal it (refreshes the JWT, not the org cache _currentOrgId reads). saveUnit
// MUST await _refreshCurrentOrgId() to prime the org BEFORE _normalizeUnit.
assert('saveUnit primes organizationId before _normalizeUnit (cold-cache create fix)',
  /async function saveUnit[\s\S]{0,1500}?_refreshCurrentOrgId\(\)[\s\S]{0,400}?_normalizeUnit\(/.test(dataLayer),
  'saveUnit must await _refreshCurrentOrgId() (when org is empty) before _normalizeUnit stamps the doc');
assert('saveUnit org-prime gated on a missing org + awaits auth settle',
  /async function saveUnit[\s\S]{0,1500}?!unit\.organizationId[\s\S]{0,200}?_awaitAuthSettled\(/.test(dataLayer),
  'saveUnit priming must be gated on !unit.organizationId and await _awaitAuthSettled() first');

if (failures.length) {
  console.error(`\nAdd room regression checks failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

console.log('\nAdd room regression checks passed.');
