// Phase 3b — per-unit plan image upload static checks.
// Mirrors the project convention (read source as text, assert with includes/regex
// — no browser exec). Run: node tests/plan-image-checks.js
'use strict';

const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const storage = read('src/data/storage.js');
const units = read('src/data/firestore-units.js');
const firestore = read('src/data/firestore.js');
const inspect = read('inspect.html');

let pass = 0, fail = 0;
function check(id, cond, msg) {
  if (cond) { pass++; console.log('[PASS] ' + id + (msg ? ' — ' + msg : '')); }
  else { fail++; console.log('[FAIL] ' + id + (msg ? ' — ' + msg : '')); }
}

// ── storage.js: uploadPlanImage ──
check('plan-upload-fn', /async function uploadPlanImage\(/.test(storage), 'uploadPlanImage exists');
check('plan-width-1600', /MAX_PLAN_WIDTH\s*=\s*1600/.test(storage), 'plan resolution cap = 1600px (bigger than 960px photo cap)');
check('plan-uses-plan-width', /_resizeImage\(file,\s*MAX_PLAN_WIDTH/.test(storage), 'uploadPlanImage resizes with MAX_PLAN_WIDTH');
check('plan-path-orgid-first', /`plans\/\$\{orgId\}\//.test(storage), 'path leads with plans/{orgId}/ (orgId-in-path tenant isolation; orgId NOT rewritten so it matches callerOrg)');
check('plan-path-helper', /function _planStoragePath\(/.test(storage), 'pure _planStoragePath helper (unit-testable)');
check('plan-no-org-failfast', /errorCode:\s*'plan\/no-org'/.test(storage), 'missing orgId fails fast WITHOUT resizing/attempting upload');
check('plan-payload-dims', /width:\s*resized\.width/.test(storage) && /height:\s*resized\.height/.test(storage), 'payload persists width/height (3c needs them to map pin coords)');
check('plan-degrade-graceful', /uploadFailed:\s*true/.test(storage) && /errorCode:\s*code/.test(storage), 'upload failure returns a degrade-graceful payload, never throws');
check('plan-window-export', /uploadPlanImage\s*\n?\s*\}\);/.test(storage) || /uploadPlanImage[\s\S]{0,40}\}\);/.test(storage), 'uploadPlanImage exposed on window');

// ── firestore-units.js: setUnitPlanImage ──
check('plan-set-fn', /async function setUnitPlanImage\(/.test(units), 'setUnitPlanImage exists');
check('plan-set-merge', /set\(patch,\s*\{\s*merge:\s*true\s*\}\)/.test(units) && /unit plan-image write/.test(units), 'setUnitPlanImage writes a {merge:true} patch (no items rewrite)');
// The no-silent-fallback contract is now centralised in _strictCloudWrite()
// (clean-code P2-1) — test the helper's contract + that each fn delegates to it.
check('strict-cloud-write-helper',
  /async function _strictCloudWrite\(/.test(units)
  && /rejected \(no local fallback\)/.test(units)
  && /e\.code !== 'firestore\/timeout'/.test(units)
  && /return \{ synced: true \}/.test(units) && /return \{ synced: false \}/.test(units),
  '_strictCloudWrite throws on a real rejection, degrades only on timeout, reports {synced}');
check('plan-set-uses-helper',
  /async function setUnitPlanImage[\s\S]{0,400}_strictCloudWrite\(/.test(units) && /return \{ planImage, synced: res\.synced \}/.test(units),
  'setUnitPlanImage delegates to _strictCloudWrite (no hand-rolled try/catch)');
check('plan-set-requires-args', /setUnitPlanImage: unitId and planImage are required/.test(units), 'guards missing unitId/planImage');

// ── inspect.html: wiring (Phase 3d — toggle + multi-floor + per-item modal) ──
check('inspect-calls-upload', /uploadPlanImage\(file,\s*\{\s*orgId/.test(inspect), 'inspect.html calls uploadPlanImage with orgId/projectId/unitId/floorId');
check('inspect-toggle',
  /function togglePlanPin\(/.test(inspect) && /id="planPinToggle"/.test(inspect) && /inspection\.planPinEnabled = !!on/.test(inspect),
  'per-inspection toggle (planPinEnabled) gates the plan/pin UI');
// 2026-06-07 — the toggle is a switch (input+slider), not a bare checkbox.
check('inspect-toggle-is-switch',
  /class="anv-switch"/.test(inspect) && /class="anv-switch-slider"/.test(inspect) && /\.anv-switch input:checked \+ \.anv-switch-slider/.test(inspect),
  'plan/pin enable control renders as an accessible toggle switch (.anv-switch)');
// 2026-06-07 — DATA-SAFETY: turning the toggle OFF must NOT delete attached plan
// floors/pins (user can re-enable + get them back). togglePlanPin only flips the
// flag + hides the UI; floors/pins are removed ONLY by an explicit ลบ action.
const _togIdx = inspect.indexOf('async function togglePlanPin(on)');
const togBody = _togIdx >= 0 ? inspect.slice(_togIdx, _togIdx + 700) : '';
check('toggle-off-keeps-plan-data',
  togBody.length > 0
    && /inspection\.planPinEnabled = !!on/.test(togBody)
    && !/currentUnit\.planFloors\s*=/.test(togBody)
    && !/setUnitPlanFloors/.test(togBody)
    && !/deletePlanPin/.test(togBody)
    && !/_planPins\s*=\s*\[\]/.test(togBody),
  'togglePlanPin must NOT delete planFloors/pins when turned off — only flip the flag + hide the UI');
check('inspect-section-render',
  /async function renderPlanPinSection\(/.test(inspect) && /await renderPlanPinSection\(\)/.test(inspect),
  'renderPlanPinSection exists + is AWAITED after inspection loads (Fix 1: load-order race — not a premature fire-and-forget call in renderUnitInfo)');
check('inspect-multifloor-attach',
  /async function handleAddFloor\(/.test(inspect) && /setUnitPlanFloors\(_pinUnitId\(\), floors\)/.test(inspect) && /function renderPlanFloors\(/.test(inspect),
  'multi-floor attach: handleAddFloor → setUnitPlanFloors; renderPlanFloors lists floors');
check('inspect-floor-id-upload', /uploadPlanImage\(file, \{ orgId,[\s\S]{0,80}floorId: floorId \}\)/.test(inspect),
  'each floor uploads under its own floorId (multi-plan storage)');
check('inspect-floor-relabel', /async function relabelFloor\(/.test(inspect) && /ชื่อชั้น เช่น ชั้น 35/.test(inspect),
  'floor labels are user-editable (e.g. ชั้น 35 — must not auto-start at 1)');
check('inspect-removefloor-strict-cascade',
  /async function removeFloor\(/.test(inspect)
  && /catch \(e\) \{ failures\+\+/.test(inspect)
  && /ยังไม่ลบชั้นนี้/.test(inspect),
  'removeFloor surfaces a failed pin delete (no silent empty-catch swallow) and aborts the floor removal so a pin never orphans on a deleted floor');
check('inspect-timeout-wrapped', /withTimeout\(\s*\n?\s*uploadPlanImage/.test(inspect), 'plan upload is timeout-wrapped');

// ── Per-instance plan pin (Phase 1) — each sub-defect point pins its own spot ──
check('inspect-perinstance-pinrow',
  /function _pinRow\(itemId, instId\)/.test(inspect)
  && /function renderItemPinRow\(item\) \{ return _pinRow\(item\.id, ''\); \}/.test(inspect)
  && /_pinRow\(item\.id, inst\.id\)/.test(inspect),
  'shared _pinRow(itemId,instId) renders a pin button for BOTH the item-level point AND each instance (จุดที่ N)');
check('inspect-perinstance-modal',
  /async function openPinModal\(itemId, instId\)/.test(inspect)
  && /_pinModalInstId = instId \|\| ''/.test(inspect)
  && /instId: _pinModalInstId \|\| ''/.test(inspect),
  'pin modal carries _pinModalInstId — savePlanPin records the instance (no hardcoded instId="")');
check('inspect-perinstance-cascade',
  /_deletePinForPoint\(itemId, instId\)/.test(inspect)
  && /async function _deletePinForPoint\(/.test(inspect)
  && /ลบหมุดของจุดนี้ไม่สำเร็จ/.test(inspect),
  'removeDefectPoint cascade-deletes the instance pin (strict — surfaces a failure, no orphan)');

// ── Panel fix #1 (Agent B BLOCKER): _normalizeUnit must preserve planImage ──
check('normalize-keeps-planimage', /planImage:\s*unit\.planImage\s*\|\|\s*null/.test(firestore),
  '_normalizeUnit preserves planImage through the whitelist (else it vanishes on reload)');

// ── Panel fix #2 (Agent A): setUnitPlanImage reports synced vs local-degrade ──
check('set-returns-synced', /return \{ planImage, synced: res\.synced \}/.test(units),
  'setUnitPlanImage returns {planImage, synced} (synced threaded from _strictCloudWrite)');
check('handler-checks-synced', /res && res\.synced === false/.test(inspect),
  'handlers show a not-synced warning instead of false success when a write only landed locally');

// ── Panel fix #3 (Agent A): client-side type + size guards ──
check('guard-not-image', /errorCode:\s*'plan\/not-image'/.test(storage) && /\^image\\\//.test(storage),
  'non-image rejected with plan/not-image before resize');
check('guard-too-large', /errorCode:\s*'plan\/too-large'/.test(storage) && /MAX_PLAN_BYTES/.test(storage),
  'resized image over 5MiB rejected with plan/too-large before upload');
check('guard-decode-failed', /errorCode:\s*'plan\/decode-failed'/.test(storage),
  '_resizeImage rejection becomes a degrade-graceful plan/decode-failed payload (never throws)');
check('handler-maps-codes', /plan\/too-large/.test(inspect) && /plan\/not-image/.test(inspect),
  'handler maps plan/* error codes to clear Thai messages');

// ── Panel fix #5 (Agent C): sanitize URL-derived path segments ──
check('path-sanitized', /replace\(\/\[\^A-Za-z0-9_-\]\/g,\s*'_'\)/.test(storage),
  '_planStoragePath sanitizes projectId/unitId to safe object-name segments');

// ── Phase 3c — planPins CRUD (data layer) ──
check('pins-crud-exists',
  /async function getPlanPins\(/.test(units) && /async function savePlanPin\(/.test(units) && /async function deletePlanPin\(/.test(units),
  'getPlanPins / savePlanPin / deletePlanPin exist');
check('pins-subcollection-path', /\.doc\(unitId\)\.collection\('planPins'\)/.test(units),
  'pins live under units/{unitId}/planPins (rule gates on parent unit org)');
check('pins-doc-id-planpointkey', /planPointKey\(pin\.itemId,\s*pin\.instId\)/.test(units),
  'pin doc id = planPointKey(itemId,instId) so a defect maps to exactly one pin');
check('pins-clamp-xy',
  /x:\s*Math\.max\(0,\s*Math\.min\(1,\s*Number\(pin\.x\)\)\)/.test(units) && /y:\s*Math\.max\(0,\s*Math\.min\(1,\s*Number\(pin\.y\)\)\)/.test(units),
  'savePlanPin clamps x/y to [0,1]');
check('pins-stamps-org-createdby', /organizationId:\s*orgId/.test(units) && /createdBy:\s*_currentUid\(\)/.test(units),
  'pin stamps organizationId + createdBy (createdBy==callerUid required by create rule)');
check('pins-save-uses-helper',
  /async function savePlanPin[\s\S]{0,1400}_strictCloudWrite\(/.test(units) && /return \{ key, pin: rec, synced: res\.synced \}/.test(units),
  'savePlanPin delegates to _strictCloudWrite + reports {synced}');

// ── Phase 3d — per-item pin modal (popup) + floor select ──
check('pin-modal-functions',
  /async function openPinModal\(/.test(inspect) && /function onPinPlanTap\(/.test(inspect)
  && /async function confirmPinPlacement\(/.test(inspect) && /async function removeCurrentPin\(/.test(inspect)
  && /function closePinModal\(/.test(inspect),
  'pin modal functions exist (open/tap/confirm/remove/close)');
check('pin-modal-markup',
  /id="pinModal"/.test(inspect) && /id="pinPlanImg"/.test(inspect) && /id="pinFloorSelect"/.test(inspect)
  && /position:fixed;inset:0/.test(inspect),
  'pin popup modal present (fixed overlay + big plan img + floor select)');
check('pin-per-item-row',
  /function renderItemPinRow\(/.test(inspect) && /(result === 'fail'|isFail) \? renderItemPinRow\(item\)/.test(inspect),
  'pin control lives IN the Fail item card (renderItemPinRow, shown when result=fail)');
check('pin-floor-select',
  /function onPinFloorChange\(/.test(inspect) && /_pinModalFloorId/.test(inspect) && /function _loadPinModalFloor\(/.test(inspect),
  'floor selector switches the plan shown in the modal');
check('pin-taptonorm-clamps',
  /function _tapToNorm\(/.test(inspect) && /Math\.max\(0,\s*Math\.min\(1,\s*x\)\)/.test(inspect) && /Math\.max\(0,\s*Math\.min\(1,\s*y\)\)/.test(inspect),
  '_tapToNorm clamps tap coords to [0,1]');
check('pin-confirm-saves-floor',
  /savePlanPin\(_pinUnitId\(\), \{ x: _pinPending\.x, y: _pinPending\.y, itemId: _pinModalItemId, instId: _pinModalInstId \|\| '', floorId: _pinModalFloorId \}\)/.test(inspect),
  'confirmPinPlacement saves x/y/itemId/instId(per-instance)/floorId for the modal point + selected floor');
check('pin-dots-positioned', /left:'\s*\+\s*\(x \* 100\)\s*\+\s*'%/.test(inspect),
  'pins render as overlay dots at x*100% / y*100%');
check('pin-toggle-gates-row',
  /if \(!inspection \|\| !inspection\.planPinEnabled\) return ''/.test(inspect),
  'renderItemPinRow returns nothing when the per-inspection toggle is off');

// ── Team-test fixes (still valid under the modal architecture) ──
check('delete-uses-helper',
  /async function deletePlanPin[\s\S]{0,400}return _strictCloudWrite\(/.test(units),
  'deletePlanPin delegates to _strictCloudWrite (no silent local drop)');
check('save-updates-from-result',
  /_planPins\.findIndex\(p => p\.id === res\.pin\.id\)/.test(inspect),
  'confirmPinPlacement updates _planPins from the write result (no cloud re-read)');
check('remove-updates-locally',
  /_planPins = _planPins\.filter\(p => p\.id !== pin\.id\)/.test(inspect),
  'removeCurrentPin updates state from the delete (same tier), not a re-read');

// ── Phase 3d R1 — multi-floor data foundation ──
check('floors-migrate-helper',
  /function _migratePlanFloors\(/.test(firestore)
  && /return \[Object\.assign\(\{ floorId: 'f_legacy', label: 'ชั้น 1', order: 1 \}, unit\.planImage\)\]/.test(firestore),
  '_migratePlanFloors converts a legacy single planImage → planFloors[0] (label ชั้น 1)');
check('normalize-keeps-planfloors', /planFloors: _migratePlanFloors\(unit\)/.test(firestore),
  '_normalizeUnit preserves planFloors (canonical multi-floor array)');
check('inspection-planpin-toggle', /planPinEnabled: Boolean\(insp\.planPinEnabled\)/.test(firestore),
  '_normalizeInspection carries the per-inspection planPinEnabled toggle');
check('pin-has-floorid', /floorId: pin\.floorId \|\| ''/.test(units),
  'savePlanPin records floorId (which plan/floor the pin sits on)');
check('set-planfloors-fn',
  /async function setUnitPlanFloors\(/.test(units) && /unit plan-floors write/.test(units) && /_strictCloudWrite\(/.test(units),
  'setUnitPlanFloors writes the multi-floor array via the strict no-silent-fallback contract');

console.log('\n=== plan-image: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
