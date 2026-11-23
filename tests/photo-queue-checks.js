'use strict';

const fs = require('fs');
const path = require('path');

const inspect = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
const legacyPrint = fs.readFileSync(path.join(__dirname, '..', 'src', 'print', 'legacyBrowserPrint.js'), 'utf8');
const inspectRuntime = inspect + '\n' + legacyPrint;
// 2026-05-19 Phase 2 split: firestore.js was broken into 5 modules.
// Tests concatenate them as one corpus so existing static regex
// checks keep working without per-test path changes.
const _fs = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => fs.readFileSync(path.join(__dirname, '..', 'src', 'data', f), 'utf8'))
  .join('\n\n/* === module boundary === */\n\n');
const firestore = _fs;
const storage = fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'storage.js'), 'utf8');
const storageRules = fs.readFileSync(path.join(__dirname, '..', 'storage.rules'), 'utf8');

const results = [];
function check(id, condition, message) {
  results.push({ id, ok: Boolean(condition), message });
}

check('storage-indexeddb-cache', storage.includes('cachePendingPhotoBlob') && storage.includes('PHOTO_BLOB_DB'), 'storage.js caches pending photo blobs in IndexedDB');
check('storage-pending-file', storage.includes('getPendingPhotoFile') && storage.includes('new File'), 'storage.js can rebuild a File for retry upload');
check('storage-object-url', storage.includes('getPendingPhotoObjectUrl'), 'storage.js can restore local object URLs after reload');

check('handle-cache-before-upload', inspect.includes('await cachePendingPhotoBlob(localPhoto.photoId, file'), 'inspect.html stores the selected photo blob before upload');
check('handle-stable-photo-id', inspect.includes('photoId: localPhoto.photoId'), 'uploadPhoto receives the same photoId as the local preview');
check('queue-has-photo-id', inspect.includes('photoId: photo.photoId') && inspect.includes("type: 'photo_retry'"), 'photo_retry queue entries include the photoId');
check('hydrate-pending-previews', inspect.includes('async function hydratePendingPhotoPreviews()') && inspect.includes('getPendingPhotoObjectUrl(photo.photoId)'), 'inspect.html hydrates pending previews from IndexedDB');
check('render-pending-no-broken-img', inspect.includes('รอส่งรูป<br>ถ่ายใหม่ถ้าจำเป็น'), 'renderPhotoGrid shows a pending placeholder instead of an empty broken image');
// 2026-06-16 — P1 (nipatacompany, bug #2): non-dev photo upload was denied because
// the storage photo rule gated org via inspectionInCallerOrg() → firestore.get(),
// which DENIES for non-developers in this project (devs masked by isDeveloper()
// short-circuit). Fix = orgId-in-path (mirror plans/reports/exports, no firestore.get).
check('storage-photo-orgid-path',
  storage.includes('inspections/${orgId}/${projectId}/${unitId}/${inspectionId}/${safeItemId}/${photoId}'),
  'uploadPhoto builds an orgId-prefixed storage path (no firestore.get needed in the rule)');
check('storage-photo-no-org-guard',
  /errorCode: 'storage\/no-org'/.test(storage) && /const orgId = context\.orgId/.test(storage),
  'uploadPhoto resolves orgId and fails fast (storage/no-org) before resize when org is missing');
check('handle-photo-passes-org',
  /orgId: inspection\.organizationId \|\|/.test(inspect),
  'handlePhoto / per-instance upload pass the inspection org into uploadPhoto context');
check('queue-photo-retry-has-org',
  /type: 'photo_retry'[\s\S]{0,300}orgId: inspection\.organizationId/.test(inspect),
  'queuePhotoRetry stamps orgId on the op so the deferred replay lands on the org path');
check('retry-replay-passes-org',
  /orgId: op\.orgId \|\|/.test(firestore),
  'processPendingQueue photo_retry replay passes orgId (op.orgId) to uploadPhoto');
check('storage-rules-orgid-photo-block',
  /match \/inspections\/\{orgId\}\/\{projectId\}\/\{unitId\}\/\{inspectionId\}\/\{itemId\}\/\{fileName\}/.test(storageRules)
    && /match \/inspections\/\{projectId\}\/\{unitId\}\/\{inspectionId\}\/\{itemId\}\/\{fileName\}/.test(storageRules),
  'storage.rules has the NEW orgId-in-path inspection photo block AND keeps the legacy 5-segment block for back-compat');
check('storage-rules-orgid-photo-no-firestore-get',
  !/match \/inspections\/\{orgId\}[\s\S]{0,400}firestore\.get/.test(storageRules),
  'the new orgId-in-path inspection photo block does NOT use firestore.get (the non-dev denial cause)');
// 2026-06-16 — duplicate round-1 drafts (from the create-failure window) all
// synced → renderRoundTabs showed 5 identical "Round 1" pills. Dedup by round.
check('round-tabs-dedup-by-round',
  /const byRound = new Map\(\);/.test(inspect)
    && /Array\.from\(byRound\.values\(\)\)\.sort\(\(a, b\) => \(a\.round \|\| 0\) - \(b\.round \|\| 0\)\)/.test(inspect),
  'renderRoundTabs dedups round pills by round number (one pill per round, prefers the open inspection)');
// 2026-06-16 — duplicate drafts (create-failure window) fragmented planPin+photos
// across 6 docs. Prevention + cleanup: deterministic draft id (idempotent create)
// + getInspectionHistory excludes consolidated (supersededBy) dupes.
check('draft-id-deterministic',
  /id: 'insp_' \+ UNIT_ID \+ '_r' \+ \(\(currentUnit\.currentRound \|\| 0\) \+ 1\)/.test(inspect),
  'makeDraftInspection uses a deterministic per-(unit,round) id so reopen/retry reuses the draft instead of creating a duplicate');
check('history-excludes-superseded',
  /\.filter\(d => !\(d\.data\(\) && d\.data\(\)\.supersededBy\)\)/.test(firestore)
    && /i\.roomId === unitId\) && !i\.supersededBy/.test(firestore),
  'getInspectionHistory excludes consolidated duplicate drafts (supersededBy) in both cloud and local paths');
// 2026-06-16 — P1: a storage/unauthorized upload failure is usually a stale ID
// token; refresh the token and retry the upload once (mirrors add-room self-heal).
check('photo-upload-token-self-heal',
  /async function _uploadPhotoWithTokenRetry/.test(inspect)
    && /_isStorageAuthError\(photo\.errorCode\)[\s\S]{0,200}getIdToken\(true\)[\s\S]{0,120}uploadPhoto/.test(inspect)
    && /const photo = await _uploadPhotoWithTokenRetry\(file, inspection\.id, itemId/.test(inspect),
  'handlePhoto + handleInstancePhoto upload through _uploadPhotoWithTokenRetry (refresh token + retry on unauthorized)');
// 2026-06-16 — P2: a blob: preview URL persisted from a prior session is dead
// after reload; hydration must rebuild it from IndexedDB instead of trusting the
// stale string (the bug that made photos vanish after reload).
check('hydrate-rebuilds-dead-blob-preview',
  /_livePreviewIds\.has\(photo\.photoId\) && \(photo\.localUrl \|\| photo\.previewUrl\)\) return/.test(inspect)
    && /_livePreviewIds\.add\(photo\.photoId\)/.test(inspect),
  'hydratePendingPhotoPreviews only skips re-hydration for live in-session previews, not stale persisted blob URLs');
// 2026-06-16 — P1 (nipatacompany): a NON-developer org admin could not create
// inspections (permission-denied loop + photo 403 cascade) because the draft was
// born org-less and _currentOrgId() returned '' on a cold open → creatingInOwnOrg()
// denied ('' != callerOrg(); devs were masked by the isDeveloper() bypass).
// Fix 1: stamp org from the already-loaded unit. Fix 2: force-refresh the priming
// token. Fix 3: heal an empty org on queue replay so a poisoned draft drains.
check('draft-stamps-unit-org',
  /organizationId:\s*\(currentUnit && currentUnit\.organizationId\)\s*\|\|\s*''/.test(inspect),
  'makeDraftInspection() stamps organizationId from the loaded currentUnit, removing the cold-open token-claim race');
check('org-refresh-forces-token',
  /getIdTokenResult\(true\)/.test(firestore) && /async function _refreshCurrentOrgId/.test(firestore),
  '_refreshCurrentOrgId() force-refreshes the token (getIdTokenResult(true)) so the org claim is current on cold open');
check('queue-heals-empty-org',
  /if \(!out\.organizationId\)\s*\{[\s\S]{0,120}_currentOrgId\(\)/.test(firestore),
  '_healQueuedCreatedBy re-stamps an EMPTY organizationId from the signed-in caller claim (never overwrites a real org)');
check('draft-replay-routes-through-heal',
  /const writeNow = Object\.assign\(\{\}, _healQueuedCreatedBy\(op\.data\)/.test(firestore),
  'inspection_draft queue replay passes op.data through _healQueuedCreatedBy so a poisoned empty-org op gets re-stamped instead of looping');
// 2026-06-17 — the TEMP create-denied diagnostic was REMOVED after the
// nipatacompany root cause was fixed + covered by tests. Assert it is GONE so
// it cannot silently creep back (it logged the user's token claims/email to the
// console). The permanent window.__lastFirestoreError + the self-heal retry stay.
check('temp-create-diagnostic-removed',
  !/__lastCreateDiag/.test(firestore) && !/DENIED-DIAG/.test(firestore),
  'the TEMP DENIED-DIAG payload/claims console logging must be removed from production');
// 2026-06-16 — UX: a persistent auth/permission failure must NOT spam red
// toasts + retry forever (felt like the app was broken). One calm, actionable
// "session expired → re-login" state instead.
check('autosave-is-silent',
  /saveDraft\(\{ silent: true \}\)/.test(inspect)
    && /async function saveDraft\(opts = \{\}\)/.test(inspect)
    && /if \(!opts\.silent\) showToast\('บันทึกในเครื่องแล้ว/.test(inspect),
  'autoSaveDraft calls saveDraft({silent:true}) and saveDraft suppresses the per-tick save toast on autosave');
check('photo-save-is-silent',
  /await saveDraft\(\{ silent: true \}\);   \/\/ photo handler shows its own/.test(inspect)
    && /await saveDraft\(\{ silent: true \}\);   \/\/ per-point photo handler/.test(inspect)
    && /return saveDraft\(\);/.test(inspect),
  'photo-add / custom-item mutations call saveDraft({silent:true}) — their own toast is the feedback — while the explicit Save button (return saveDraft()) stays loud');
check('auth-blocked-graceful-state',
  /function _isAuthBlockedError/.test(inspect)
    && /function _markAuthBlocked/.test(inspect)
    && /if \(_authBlocked \|\| _authBlockedNow\(\)\) \{ _markAuthBlocked\(\); updateQueueBadge\(\); return; \}/.test(inspect),
  'updateStatusBar short-circuits to a single auth-blocked state (no sync-retry spam) on permission-denied');
check('auth-blocked-actionable-relogin',
  /function _reLogin/.test(inspect) && /เซสชันหมดอายุ/.test(inspect) && /signOut\(\)/.test(inspect),
  'the auth-blocked banner is tappable and re-logs in (signOut → index)');
// 2026-06-16 — ROOT CAUSE of photo-pending: currentUid() returned PUBLIC_USER_ID
// first (06b3d02 leftover), so makeDraftInspection stamped createdBy=
// "public-link-user" != auth.uid → the inspection create rule denied the save →
// inspection never reached Firestore → photos could never upload. currentUid()
// must be AUTH-FIRST (mirror firestore.js _currentUid / commit 9546a99).
check('currentUid-is-auth-first',
  /function currentUid\(\)\s*\{[\s\S]{0,1200}auth\.currentUser\.uid[\s\S]{0,200}PUBLIC_USER_ID/.test(inspect)
    && !/function currentUid\(\)\s*\{\s*if \(typeof PUBLIC_USER_ID/.test(inspect),
  'currentUid() returns the real auth uid before the PUBLIC_USER_ID fallback');
check('normalizeInspection-heals-public-sentinel-createdBy',
  /createdBy: \(insp\.createdBy && insp\.createdBy !== 'public-link-user'\) \? insp\.createdBy : _currentUid\(\)/.test(firestore),
  '_normalizeInspection replaces a stale public-link-user createdBy with the real uid so the create rule passes');
// 2026-06-16 — the pending-QUEUE replay does a raw set(op.data) with no
// _normalizeInspection, so a write queued before the fix would replay
// createdBy=public-link-user forever (create rule denies) and block every later
// queued op incl. photo_retry. Heal the sentinel on replay too.
check('queue-replay-heals-public-sentinel-createdBy',
  /function _healQueuedCreatedBy/.test(firestore)
    && /_healQueuedCreatedBy\(op\.data\)/.test(firestore),
  'processPendingQueue heals a legacy public-link-user createdBy before replaying a queued set/update');
// 2026-06-16 — Symmetric one-shot self-heal: a permission-denied during a cloud
// CREATE is almost always a stale ID token (rules gate on uid/org claims, not
// client state). saveInspection() + createDefectFromItem() must mirror
// saveRoomForm()'s pattern — force-refresh the token and retry the write ONCE
// before any offline fallback. Asymmetry here was a key reason a cold-open
// create looped forever for a non-dev org user (PT Brain: developer-bypass
// masked an empty-org payload; fixed commit b065a47).
check('permission-denied-helper',
  /function _isPermissionDeniedError\(e\)/.test(firestore)
    && /indexOf\('permission-denied'\)/.test(firestore),
  '_isPermissionDeniedError() classifies a Firestore permission-denied / insufficient-permissions rejection so writers can refresh the token and retry');
check('saveInspection-permission-denied-self-heal',
  /try \{\s*return await attemptCloudWrite\(\);\s*\} catch \(e\) \{[\s\S]{0,800}_isPermissionDeniedError\(e\)[\s\S]{0,260}getIdToken\(true\)[\s\S]{0,120}return await attemptCloudWrite\(\)/.test(firestore),
  'saveInspection force-refreshes the ID token and retries the cloud write ONCE on permission-denied before falling back to the offline queue (mirrors saveRoomForm self-heal)');
check('createDefect-permission-denied-self-heal',
  /_isPermissionDeniedError\(e\) && auth && auth\.currentUser[\s\S]{0,120}getIdToken\(true\)[\s\S]{0,300}'defect write retry'/.test(firestore),
  'createDefectFromItem force-refreshes the ID token and retries the defect write ONCE on permission-denied before throwing');

check('queue-photo-retry-branch', firestore.includes("op.type === 'photo_retry'"), 'processPendingQueue handles photo_retry');
check('queue-upload-photo', /const uploaded = await _queueWithTimeout\([\s\S]{0,200}uploadPhoto\(file, op\.inspectionId, op\.itemId/.test(firestore), 'photo_retry uploads the cached file to Storage (timeout-wrapped)');
check('queue-patch-inspection', firestore.includes('Pending photo placeholder not found') && firestore.includes('items: nextItems'), 'photo_retry patches the inspection item photo after upload');
check('queue-no-silent-drop', firestore.includes('Unknown queue operation'), 'unknown queue operations no longer get silently processed');
check('queue-keeps-evidence', firestore.includes("op.type === 'photo_retry') remaining.push(op)"), 'photo_retry evidence is not dropped after five retries');
check('queue-compacts-inspection-drafts',
  firestore.includes('function _compactPendingQueue') &&
  firestore.includes('latestDraftByInspection') &&
  /enqueuePendingWrite[\s\S]{0,500}_compactPendingQueue/.test(firestore),
  'inspection_draft queue keeps only the latest snapshot per inspection to prevent localStorage quota growth');
check('localstorage-quota-cleanup-retry',
  firestore.includes('function _runLocalStorageQuotaCleanup') &&
  firestore.includes('function _showLocalStorageQuotaToast') &&
  /catch \(e\)[\s\S]{0,700}_runLocalStorageQuotaCleanup\(key\)[\s\S]{0,500}localStorage\.setItem/.test(firestore),
  '_localSet cleans stale cache and retries before showing the scary quota toast');

// Save draft uses the same resilient helper as submit/commit now. A cloud
// timeout must fall back to local cache instead of leaving the user stuck on
// "save draft timed out".
// 2026-05-17 Codex review: saveDraft is now LOCAL-FIRST (no waiting for
// cloud) — checks reflect the new shape. Cloud sync runs in background.
check('save-draft-local-first-helper', /async function saveDraft\(opts = \{\}\)[\s\S]{0,2000}saveInspection\(inspection,\s*\{\s*localOnly:\s*true\s*\}\)/.test(inspect), 'saveDraft saves to localStorage first (no cloud wait)');
check('save-draft-bg-sync-feedback', /บันทึกในเครื่องแล้ว · จะส่งขึ้นระบบเองเมื่อมีเน็ต/.test(inspect), 'saveDraft shows clear background-sync status text');
// 2026-05-18: submit/commit now pass {inspectionOverride: inspection} so
// submitInspection performs the single authoritative cloud write — no more
// pre-save + submit-save duplication.
check('submit-timeout', /withTimeout\([\s\S]{0,400}submitInspection\(inspection\.id,\s*\{\s*inspectionOverride:\s*inspection\s*\}\)[\s\S]{0,300}CLOUD_SUBMIT_TIMEOUT_MS,\s*'submit'\s*\)/.test(inspect), 'submit modal calls submitInspection with inspectionOverride');
check('commit-refresh', inspect.includes("'submit before commit'") && inspect.includes('_openSignOffDialog();'), 'Commit from draft submits with id and refreshes before opening sign-off');
check('commit-passes-override', /submitInspection\(inspection\.id,\s*\{\s*inspectionOverride:\s*inspection\s*\}\)[\s\S]{0,200}'submit before commit'/.test(inspect), 'commit modal passes inspectionOverride to submitInspection (single authoritative save)');
check('commit-reload-timeout', /withTimeout\(getInspectionById\(inspection\.id\),\s*CLOUD_RELOAD_TIMEOUT_MS,\s*'reload inspection'\)/.test(inspect), 'commit modal reloads inspection with timeout before sign-off dialog');

// Delete-pending photo must also remove the IndexedDB blob — otherwise stale
// blobs accumulate and a re-uploaded photo with the same id could collide.
check('delete-removes-idb-blob', inspect.includes('removePendingPhotoBlob(removed.photoId)'), 'removeItemPhoto removes the IndexedDB blob for pending photos');

// Print: pending photos must NOT render <img> with empty src (broken image).
// Must show explicit "upload pending" placeholder instead.
check('print-pending-placeholder', inspectRuntime.includes('upload pending') && inspectRuntime.includes('pd-photo-card'), 'printPhotoStrip renders an "upload pending" placeholder when no src is available');
check('print-no-broken-img', /printPhotoStrip[\s\S]{0,2000}?if\s*\(!src\)/.test(inspectRuntime), 'printPhotoStrip guards against rendering an <img> with an empty src');

// withTimeout helper itself must reject (not silently resolve) on timeout.
check('withTimeout-rejects', inspect.includes('function withTimeout(') && inspect.includes('reject(new Error') && inspect.includes('timed out'), 'withTimeout rejects with a timed-out error so finally blocks run');

// Photo upload timeout must tolerate cellular networks (>=20 s).
check('upload-timeout-cellular', /uploadPhoto\([\s\S]*?\)\s*,\s*25000\s*,\s*'photo upload'/.test(inspect), 'photo upload timeout is at least 20 s for cellular tolerance (25 s)');

// storage.js must capture e.code (not just e.message) and expose the
// diagnostic on window so the UI / DevTools can self-diagnose rules vs bucket vs network.
const config = fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'firebase.js'), 'utf8');
check('storage-error-code', storage.includes('e.code') && storage.includes('window.__lastStorageError'), 'storage.js captures e.code and exposes window.__lastStorageError');
check('storage-diagnostic-fn', storage.includes('uploadPhotoDiagnostic'), 'storage.js exports uploadPhotoDiagnostic for tests/UI');

// firebase.js must probe the bucket at init so a misconfigured bucket name
// or missing rules surface a clear console warning rather than silent fails.
check('firebase-bucket-probe', config.includes('__bucket_probe__') && config.includes('storage/object-not-found') && config.includes('storage/unauthorized'), 'firebase.js probes storage bucket at init and treats object-not-found AND unauthorized (rules-active) as healthy');
check('firebase-bucket-warn', config.includes('__storageBucketProbeError'), 'firebase.js exposes window.__storageBucketProbeError on probe failure');

// UI must offer a manual "Retry sync" affordance and surface the storage
// error code in the pending toast.
check('retry-sync-button', inspect.includes('retrySyncBtn') && inspect.includes('manualRetrySync'), 'inspect.html has a Retry sync button + handler');
check('toast-shows-error-code', inspect.includes('window.__lastStorageError') && inspect.includes('codeSuffix'), 'pending toast surfaces the storage error code when present');

// Print path must warn the user when there are still pending photos so they
// don't ship a PDF full of "upload pending" placeholders by accident.
check('print-pending-confirm', inspectRuntime.includes('_countPendingPhotos') && inspectRuntime.includes('upload pending') && /confirm\([\s\S]{0,200}อัปโหลดไม่เสร็จ/.test(inspectRuntime), 'printOrShare confirms before printing if any photo is still pending');

// ── Flow-fix series ─────────────────────────────────────────────────────
// Mobile sticky bar must expose a single primary action that adapts to
// workflow state, so the user never has to scroll to the header to advance.
check('sticky-primary-button', inspect.includes('id="stickyPrimaryBtn"') && inspect.includes('onStickyPrimary') && inspect.includes('updateStickyPrimary'), 'sticky bar has a workflow-aware primary action button');
check('sticky-primary-states', inspect.includes('isFinal') && inspect.includes("status === 'submitted'") && inspect.includes('Save & Submit') && inspect.includes('Print / PDF'), 'sticky primary action covers draft/all-done/submitted/final states');

// Submit must use the in-app modal stepper (not the legacy native confirm).
check('submit-modal-stepper', inspect.includes('id="submitOverlay"') && inspect.includes('id="submitSteps"') && inspect.includes('onSubmitConfirm'), 'submit uses an app modal with a step list');
check('submit-stepper-stages', inspect.includes('data-step="save"') && inspect.includes('data-step="submit"') && inspect.includes('data-step="reload"') && inspect.includes('data-step="done"'), 'submit stepper has save / submit / reload / done stages');

// Commit must use the same pattern — no native confirm() on the draft path.
check('commit-modal-stepper', inspect.includes('id="commitOverlay"') && inspect.includes('id="commitSteps"') && inspect.includes('onCommitConfirm'), 'commit uses an app modal with a step list');
check('commit-no-native-confirm', !/openSignOff[\s\S]{0,500}confirm\(/.test(inspect), 'openSignOff() no longer calls native confirm()');

// Concurrency lock — autosave + manual save must not stack writes.
check('operation-lock', inspect.includes('let operationLock') && inspect.includes('setOperationLock') && inspect.includes('clearOperationLock'), 'operationLock global + helpers exist');
check('autosave-respects-lock', /setTimeout\(function _autoSaveTick\(\)\s*\{[\s\S]{0,300}?if\s*\(isLocked\(\)\)\s*\{\s*saveTimer = setTimeout\(_autoSaveTick, \d+\);\s*return;\s*\}[\s\S]{0,200}?saveDraft\(\{ silent: true \}\)/.test(inspect), 'autoSaveDraft skips its tick while a manual op is in flight, then calls the silent autosave');
check('savedraft-takes-lock', /async function saveDraft\(opts = \{\}\)[\s\S]{0,400}setOperationLock\('save'\)/.test(inspect), 'saveDraft acquires the operation lock');
check('submit-takes-lock', inspect.includes("setOperationLock('submit')") && inspect.includes("setOperationLock('commit')"), 'submit + commit acquire distinct lock reasons');

// Sync re-entry guard — duplicate online-event sync removed.
check('sync-in-flight-guard', inspect.includes('let syncInFlight') && /if\s*\(syncInFlight\)\s*return/.test(inspect), 'syncPendingQueueAndRefresh has a re-entry guard');
check('online-no-duplicate-sync', !/online[\s\S]{0,200}updateStatusBar\(\);[\s\S]{0,80}syncPendingQueueAndRefresh\(\)/.test(inspect), 'online event no longer calls syncPendingQueueAndRefresh() in addition to updateStatusBar()');

// photo_retry per-step timeouts so a stuck mobile network cannot hang sync.
check('photo-retry-upload-timeout', firestore.includes("_queueWithTimeout") && firestore.includes("'photo_retry upload'"), 'photo_retry uploadPhoto wrapped in a per-step timeout');
check('photo-retry-fetch-timeout', firestore.includes("'photo_retry fetch'"), 'photo_retry inspection fetch wrapped in a timeout');
check('photo-retry-write-timeout', firestore.includes("'photo_retry write'"), 'photo_retry inspection patch wrapped in a timeout');
check('queue-last-error-surface', firestore.includes('window.__lastQueueError'), 'processPendingQueue surfaces the most recent error to the UI');

// Submit safety — strict saveInspection on the final transition + no silent
// localStorage fallback inside createDefectFromItem.
// 2026-05-18: submitInspection now passes explicit timeoutMs alongside
// strict:true, so we look for the strict flag (with optional timeoutMs).
check('save-strict-mode', firestore.includes('opts.strict') && /saveInspection\(inspection,\s*\{\s*strict:\s*true(?:\s*,\s*timeoutMs:\s*\d+)?\s*\}\)/.test(firestore), 'saveInspection has a strict mode used by submitInspection');
check('defect-no-silent-fallback', !/createDefectFromItem[\s\S]{0,500}catch\s*\(e\)\s*\{[\s\S]{0,200}_localGet\(LOCAL_KEYS\.DEFECTS\)/.test(firestore), 'createDefectFromItem no longer falls back to localStorage on Firebase failure');

// Pending-photo pre-submit warning + retry-first affordance.
check('submit-pending-warn', inspect.includes('id="submitWarn"') && inspect.includes('id="submitWarnCount"') && inspect.includes('onSubmitRetrySync'), 'submit modal shows pending-photo warning + retry-first button');
check('commit-pending-warn', inspect.includes('id="commitWarn"') && inspect.includes('onCommitRetrySync'), 'commit modal shows pending-photo warning + retry-first button');

// ── Bug fix series 2026-05-17 ───────────────────────────────────────────
// Bug 1: Add Room save should navigate to inspect.html for the new unit.
// 2026-05-28: saveRoomForm extracted to src/ui/room-modal.js. Concatenate
// index.html + room-modal.js so the existing regex still verifies the same
// invariant regardless of which file the body lives in. Same pattern as
// commit a644e74 (legacyBrowserPrint extraction).
const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const roomModalSrc = fs.readFileSync(path.join(__dirname, '..', 'src/ui/room-modal.js'), 'utf8');
const addRoomUi = indexHtml + '\n' + roomModalSrc;
check('addroom-navigates-to-inspect', /wasNewRoom[\s\S]{0,400}window\.location\.href\s*=\s*'inspect\.html\?roomId=/.test(addRoomUi), 'saveRoomForm redirects to inspect.html?roomId=<id> after a NEW room is saved (Bug 1)');
check('addroom-edit-still-toasts', /wasNewRoom[\s\S]{0,800}else\s*\{\s*showToast\('✅ แก้ไขข้อมูลห้องแล้ว'/.test(addRoomUi), 'edit-room path keeps the original toast (no regression)');

// Bug 3 (2026-05-17): save-before-submit/commit needed a non-strict fallback.
// 2026-05-18 update: the pre-save was removed entirely (it duplicated the
// strict write that submitInspection already performs). The _strictSaveOrFallback
// helper is retained for potential future use but is no longer wired into
// the Submit/Commit flows — submitInspection({inspectionOverride}) is now
// the single authoritative save.
check('strict-save-helper-defined', /async function _strictSaveOrFallback\(/.test(inspect), '_strictSaveOrFallback helper definition kept (no longer auto-wired into Submit/Commit)');
check('firestore-localonly-option', /const localOnly\s*=\s*Boolean\(opts\.localOnly\)/.test(firestore) && /if\s*\(!localOnly\s*&&\s*USE_FIREBASE\s*&&\s*db\)/.test(firestore), 'saveInspection supports localOnly option');
check('strict-save-timeout-bumped', /CLOUD_SAVE_TIMEOUT_MS\s*=\s*90000/.test(inspect), 'CLOUD_SAVE_TIMEOUT_MS still defined at 90s for legacy callers');
// New shape: onSubmitConfirm / onCommitConfirm must NOT call _strictSaveOrFallback.
// They must pass the in-memory inspection as inspectionOverride so the strict
// save inside submitInspection IS the single cloud-authoritative transition.
check('submit-no-pre-save', !/onSubmitConfirm[\s\S]{0,4000}_strictSaveOrFallback/.test(inspect), 'onSubmitConfirm no longer pre-saves before submit (single authoritative write)');
check('commit-no-pre-save', !/onCommitConfirm[\s\S]{0,4000}_strictSaveOrFallback/.test(inspect), 'onCommitConfirm no longer pre-saves before submit (single authoritative write)');
check('submit-passes-override', /onSubmitConfirm[\s\S]{0,4000}submitInspection\(inspection\.id,\s*\{\s*inspectionOverride:\s*inspection\s*\}\)/.test(inspect), 'onSubmitConfirm passes inspectionOverride');
check('commit-passes-override-flow', /onCommitConfirm[\s\S]{0,4000}submitInspection\(inspection\.id,\s*\{\s*inspectionOverride:\s*inspection\s*\}\)/.test(inspect), 'onCommitConfirm passes inspectionOverride');
check('submitInspection-supports-override', /async function submitInspection\(inspectionId,\s*opts\)[\s\S]{0,2000}opts\.inspectionOverride[\s\S]{0,400}opts\.inspectionOverride\.id\s*===\s*inspectionId/.test(firestore), 'submitInspection accepts opts.inspectionOverride and uses it when id matches');
// 2026-05-19: revision-check now ALWAYS reads cloud when override is
// present (to compare draftRevision for multi-device safety). Falls back
// to the override when cloud is older or equal. Test asserts the
// guarded fast-path (override + id match + cloud read + draftRevision
// compare + eventual override assignment) all appear in submitInspection.
check('submitInspection-revision-check-or-override',
  /opts\.inspectionOverride\s*&&\s*opts\.inspectionOverride\.id\s*===\s*inspectionId[\s\S]{0,2500}getInspectionById\(inspectionId\)[\s\S]{0,2500}draftRevision[\s\S]{0,2500}inspection\s*=\s*opts\.inspectionOverride/.test(firestore),
  'submitInspection compares cloud draftRevision before using inspectionOverride');
check('submitInspection-still-strict', /opts\.inspectionOverride[\s\S]{0,5000}saveInspection\(inspection,\s*\{\s*strict:\s*true,\s*timeoutMs:\s*30000\s*\}\)/.test(firestore), 'submitInspection internal save remains strict with mobile UX timeout');
check('submitInspection-verifies-after-timeout', /catch\s*\(e\)[\s\S]{0,300}getInspectionById\(inspectionId\)[\s\S]{0,300}workflowStatus\s*===\s*'submitted'/.test(firestore), 'submitInspection verifies cloud state after a timed-out submit ACK');
check('submit-stepper-prepares', /_setStep\('submitSteps',\s*'save',\s*'active',\s*'⏳\s*Preparing/.test(inspect), 'submit stepper step 1 renamed to Preparing… (instant, no 90s pre-save wait)');
check('commit-stepper-prepares', /_setStep\('commitSteps',\s*'save',\s*'active',\s*'⏳\s*Preparing/.test(inspect), 'commit stepper step 1 renamed to Preparing… (instant, no 90s pre-save wait)');
// 2026-05-17 Codex review: submit/commit no longer proceed past save if
// the strict save fell back to offline — they fail-fast with a clear
// Thai message instead of faking "Done". The legacy "offline cache" UI
// feedback is replaced by the abort branch checked below.
// 2026-05-18: the dedicated "ต้องการ cloud" pre-save abort branch is gone
// because the pre-save itself is gone. The cloud-authoritative invariant now
// comes from submitInspection's strict internal save rethrowing on cloud
// failure → outer catch block in onSubmitConfirm/onCommitConfirm shows the
// error via _cloudWriteErrorMessage and flips the button to "Retry". Assert
// that catch path still exists and propagates the error to the user.
check('strict-fallback-aborts-submit-commit', /onSubmitConfirm[\s\S]{0,4000}catch\s*\(e\)[\s\S]{0,800}_cloudWriteErrorMessage/.test(inspect) && /onCommitConfirm[\s\S]{0,4000}catch\s*\(e\)[\s\S]{0,800}_cloudWriteErrorMessage/.test(inspect), 'submit & commit catch cloud failure and show _cloudWriteErrorMessage — no fake Done');

// ── 2026-05-17 P1 — Firestore inner timeout on EVERY write site ─────────
// Root cause that caused user's "save hangs forever in LINE WebView":
// db.collection().doc().set() can hang indefinitely when the SDK's
// offline-persistence can't sync. Every Firestore write must be wrapped
// in a hard 10s cap so the catch fires and we fall back to localStorage.
// 2026-05-27 — Regex widened. The K1 fix wraps the inspection write in
// a runTransaction body so the write call site is now `txn.set(docRef,
// ...)` after a `const docRef = db.collection(INSPECTIONS).doc(id)`
// preamble — the original 300-char window no longer reaches from the
// timeout wrapper to the set() call. Invariant unchanged: every
// inspection write must still flow through _queueWithTimeout.
check('firestore-inspection-write-timeout', /inspection write/.test(firestore) && (/_queueWithTimeout[\s\S]{0,300}INSPECTIONS\)\.doc\(id\)\.set/.test(firestore) || /_queueWithTimeout\(\s*txnPromise/.test(firestore) && /INSPECTIONS\)\.doc\(id\)/.test(firestore)), 'saveInspection Firestore write has inner timeout (direct set OR runTransaction wrapper)');
check('firestore-unit-write-timeout', /unit write/.test(firestore) && /_queueWithTimeout[\s\S]{0,300}UNITS\)\.doc\(id\)\.set/.test(firestore), 'saveUnit Firestore write has 10s inner timeout');
check('firestore-defect-write-timeout', /defect write/.test(firestore) && /_queueWithTimeout[\s\S]{0,300}DEFECTS\)\.doc\(id\)\.set/.test(firestore), 'createDefectFromItem Firestore write has 10s inner timeout');
check('firestore-unit-status-timeout', /unit status write/.test(firestore) && /_queueWithTimeout[\s\S]{0,300}UNITS\)\.doc\(unitId\)\.set\(patch/.test(firestore), 'updateUnitStatus Firestore write has 10s inner timeout');

// Bug 2: Force Pass + state-change buttons need persistent text label on mobile
// 2026-05-19 UX polish: Force Pass moved into header overflow menu
// (⋯) along with other destructive actions. In overflow menu, label
// is always visible by default (no .btn-lbl hide rule). Test now
// asserts the button still exists with Force Pass label.
check('force-pass-btn-lbl-always', /id="forcePassBtn"[\s\S]{0,200}Force Pass/.test(inspect), 'Force Pass button has Force Pass label (in overflow menu, always visible)');
check('sign-btn-lbl-always', /id="signOffBtn"[\s\S]{0,400}btn-lbl-always[\s\S]{0,40}Sign/.test(inspect), 'Sign button uses .btn-lbl-always so text stays visible on mobile');
check('btn-lbl-always-css', /\.btn-lbl-always\s*\{\s*display:\s*inline\s*\}/.test(inspect), '.btn-lbl-always CSS overrides the mobile hide rule');

// ── 2026-05-17 Codex review followup ────────────────────────────────────
// P1: Firestore READ paths must also have inner timeouts. Otherwise
// inspect.html init() stays on "Loading..." forever when .get() hangs.
// 2026-05-22 — Phase 2.5 swapped the inline `UNITS).get()` for a
// `let q = collection(UNITS); if (orgId) q = q.where(...); q.get()`
// pattern so the org filter could be applied conditionally. The
// _queueWithTimeout still wraps it; rely on the label match (same
// style as the inspections list check above) instead of pinning the
// old spelling.
check('firestore-units-read-timeout', /units list read/.test(firestore), 'getUnits Firestore .get() has inner timeout');
check('firestore-unit-by-id-read-timeout', /unit read/.test(firestore) && /_queueWithTimeout[\s\S]{0,200}UNITS\)\.doc\(unitId\)\.get/.test(firestore), 'getUnitById Firestore .get() has inner timeout');
check('firestore-inspection-by-id-read-timeout', /inspection read/.test(firestore) && /_queueWithTimeout[\s\S]{0,200}INSPECTIONS\)\.doc\(inspectionId\)\.get/.test(firestore), 'getInspectionById Firestore .get() has inner timeout');
check('firestore-inspections-list-read-timeout', /inspections list read/.test(firestore), 'getAllInspections Firestore .get() has inner timeout');
check('firestore-inspection-history-read-timeout', /inspection history read/.test(firestore), 'getInspectionHistory Firestore .get() has inner timeout');
check('firestore-projects-read-timeout', /projects list read/.test(firestore) && /project read/.test(firestore), 'getProjects + getProject Firestore .get() have inner timeouts');

// P2: Save Draft must save local FIRST, then sync cloud in background,
// so user sees feedback in <1 s instead of waiting 10 s for the cloud try.
check('save-draft-local-first', /saveInspection\(inspection,\s*\{\s*localOnly:\s*true\s*\}\)/.test(inspect) && /async function saveDraft/.test(inspect), 'saveDraft does local-first save (no waiting for cloud)');
check('save-draft-background-sync', /async function saveDraft[\s\S]{0,4000}saveInspection\(inspection(?:, \{ onTarget: [^}]*\} \})?\)\.then/.test(inspect), 'saveDraft kicks off cloud sync in background (fire-and-forget)');
check('save-draft-immediate-feedback', /บันทึกในเครื่องแล้ว — กำลังส่งขึ้นระบบ/.test(inspect), 'saveDraft shows immediate "saved locally / syncing" feedback');

// P2: Submit/Commit must NOT proceed past the save step when cloud save
// fell back to localStorage — final transition is cloud-authoritative.
// 2026-05-18: the "block on offline save" invariant moved from the pre-save
// step (now removed) into submitInspection's strict internal save. If the
// strict save inside submitInspection fails, it rethrows — the catch block
// in onSubmitConfirm/onCommitConfirm shows the error and the inspection
// stays in draft. Cloud-authoritative final transition is preserved.
check('submit-blocks-on-offline-save', /saveInspection\(inspection,\s*\{\s*strict:\s*true,\s*timeoutMs:\s*30000\s*\}\)/.test(firestore), 'submitInspection internal save is strict — failure rethrows unless cloud verification proves submitted');
check('unit-status-best-effort', /let\s+unitStatusSynced\s*=\s*true/.test(firestore) && /unitStatusSynced\s*=\s*false/.test(firestore) && /return\s*\{[\s\S]{0,250}unitStatusSynced/.test(firestore), 'unit status sync is best-effort after inspection is submitted');

// P2: Force Pass confirmation checkbox + live validation
check('force-pass-checkbox', /id="fpConfirmCheckbox"/.test(inspect) && /ยืนยัน Force Pass[\s\S]{0,40}เข้าใจ/.test(inspect), 'Force Pass modal has confirmation checkbox with explicit Thai text');
check('force-pass-validate-fn', /function _validateForcePass\(\)/.test(inspect) && /reason\.length >= 5 && checked/.test(inspect), '_validateForcePass enables OK only when name + reason + checkbox all present');
check('force-pass-confirm-checks-checkbox', /confirmForcePass[\s\S]{0,400}!checked[\s\S]{0,200}กรุณาติ๊ก checkbox/.test(inspect), 'confirmForcePass guards against checkbox unchecked');
check('force-pass-default-disabled', /id="fpConfirmBtn"[\s\S]{0,300}disabled/.test(inspect), 'Force Pass OK button starts disabled (default state)');

// Init progress indicator — kills the "stuck at Loading..." complaint
check('init-progress-element', /id="initProgress"/.test(inspect), 'inspect.html has an initProgress span in the status bar');
check('init-progress-helper', /function _setInitProgress\(text\)/.test(inspect), '_setInitProgress() helper exists');
check('init-shows-loading-unit', /กำลังโหลดข้อมูลห้อง\.\.\./.test(inspect), 'init() shows "loading unit" progress text');
check('init-shows-loading-inspection', /กำลังโหลดข้อมูลการตรวจ\.\.\./.test(inspect), 'init() shows "loading inspection" progress text');

// ── Final-state recognition ─────────────────────────────────────────────
// sign-off writes workflowStatus:'signed' + isFinal:true. Any UI affordance
// that wants to hide write actions on a terminal inspection MUST treat
// 'signed' / 'final' / isFinal:true as the same locked state.
check('final-state-helper', inspect.includes('function _isInspectionFinal'), '_isInspectionFinal() helper exists');
check('final-state-helper-signed', /_isInspectionFinal[\s\S]{0,300}'signed'/.test(inspect), '_isInspectionFinal recognises workflowStatus === signed');
check('final-state-helper-isFinal', /_isInspectionFinal[\s\S]{0,300}isFinal === true/.test(inspect), '_isInspectionFinal trusts isFinal flag');
check('signoff-uses-final-helper', /function openSignOff\(\)[\s\S]{0,800}_isInspectionFinal\(inspection\)/.test(inspect), 'openSignOff() rejects via _isInspectionFinal (no longer === final only)');
check('submit-rejects-final', /submitCurrentInspection[\s\S]{0,500}_isInspectionFinal\(inspection\)/.test(inspect), 'submitCurrentInspection rejects when inspection is already final');
check('progress-signoff-submitted-only', /signOffBtn[\s\S]{0,240}isSubmitted/.test(inspect), 'updateProgress shows Sign only after submit and hides it in final/draft states');
check('unlock-edit-flow-present', /id="unlockOverlay"/.test(inspect) && /function canUnlockEdit\(/.test(inspect) && /confirmUnlockEdit/.test(inspect), 'Back to Edit modal requires a manager/admin/developer account and a reason');
// P0 2026-11-14 — no shared credential may ship in page source.
check('unlock-no-client-secret', !/UNLOCK_EDIT_HASH|UNLOCK_EDIT_USER|unlockPassword/.test(inspect), 'inspect.html must not contain the old unlock username/password hash');
check('unlock-preserves-sign-history', /signHistory/.test(firestore) && /previousSign/.test(firestore) && /preservedAt/.test(firestore), 'unlockInspection preserves previous signatures in signHistory');
check('review-sign-primary-flow', /id="submitBtn"[\s\S]{0,220}openSignOff\(\)[\s\S]{0,160}(Review &amp; Sign|เซ็นรายงาน)/.test(inspect), 'draft primary action is Review & Sign, not a separate Submit-only step');
check('sticky-uses-final-helper', /updateStickyPrimary[\s\S]{0,500}_isInspectionFinal\(inspection\)/.test(inspect), 'updateStickyPrimary uses _isInspectionFinal — final/signed shows Print');

// Stuck-queue cleanup — orphaned photo_retry must not retry forever.
check('orphan-photo-retry-cleanup', firestore.includes('Pending photo placeholder not found') && /isOrphan[\s\S]{0,200}retries >= 3/.test(firestore), 'processPendingQueue drops orphaned photo_retry after 3 retries');
check('purge-stuck-queue', firestore.includes('purgeStuckQueueEntries'), 'purgeStuckQueueEntries() helper exposed');
check('manual-retry-shows-queue-error', inspect.includes('window.__lastQueueError') && inspect.includes('purgeStuckQueueEntries'), 'manualRetrySync surfaces queue error + offers purge for orphans');

// iOS in-app webview print fallback.
check('print-line-detection', inspectRuntime.includes('_detectIOSInApp') && /Safari\\\//.test(inspectRuntime) && /Version\\\//.test(inspectRuntime), 'printOrShare detects iOS in-app browsers via Safari/Version UA tokens (catches LINE/FB/IG/etc.)');
check('print-inapp-modal', inspectRuntime.includes('_showOpenInBrowserModal') && inspectRuntime.includes('navigator.share'), 'in-app print falls back to Web Share / clipboard URL');
check('print-clipboard-fallback', inspectRuntime.includes('navigator.clipboard'), 'print fallback uses clipboard write when share API missing');

// Print debounce — prevents stacking PDF generations from impatient tapping.
check('print-debounce-lock', /var _printInFlight\s*=\s*false/.test(inspectRuntime) && inspectRuntime.includes('_setPrintButtonsBusy'), 'printOrShare guards against double-taps with _printInFlight');
// Note: legacy double-tap-to-modal logic is no longer in the primary path —
// the new PDF flow handles all platforms uniformly. The legacy fallback
// (_legacyBrowserPrint) still uses _showOpenInBrowserModal for in-app webviews.
check('legacy-fallback-inapp-modal', /_legacyBrowserPrint[\s\S]{0,400}_showOpenInBrowserModal/.test(inspectRuntime), 'legacy print fallback opens browser modal for in-app webviews');
check('print-buttons-busy-helper', inspectRuntime.includes('_setPrintButtonsBusy'), 'print buttons disabled while print is in flight');

// ── Codex review fixes ──────────────────────────────────────────────────
// P1: purgeStuckQueueEntries must scope by type+errorPattern so unrelated
// queue ops (set/update/defect_status) are never silently dropped.
check('purge-typeFilter', firestore.includes('opts.typeFilter') && firestore.includes('opts.errorPattern'), 'purgeStuckQueueEntries supports typeFilter + errorPattern (P1)');
check('purge-returns-kept-byType', /purgeStuckQueueEntries[\s\S]{0,1500}return\s*\{[\s\S]{0,200}kept[\s\S]{0,100}byType/.test(firestore), 'purgeStuckQueueEntries returns kept count + byType breakdown');
check('manualRetry-scoped-purge', /purgeStuckQueueEntries\(1,\s*\{[\s\S]{0,200}typeFilter:\s*'photo_retry'[\s\S]{0,200}errorPattern:\s*\/Pending photo placeholder not found/.test(inspect), 'manualRetrySync uses scoped purge (typeFilter + errorPattern) so unrelated writes survive');
check('manualRetry-shows-kept-count', inspect.includes('r.kept') && inspect.includes('เก็บ') && inspect.includes('ล้างคิว photo_retry แล้ว'), 'manual retry toast reports both purged and kept counts');

// P2: updateUnitStatus must support strict mode and submit must use it
check('updateUnitStatus-strict', /async function updateUnitStatus[\s\S]{0,2000}if\s*\(strict\)\s*throw/.test(firestore) && firestore.includes('opts.strict'), 'updateUnitStatus supports strict mode that rethrows on Firebase failure (P2)');
// 2026-05-19: window was tightened from 4000 to 5000 because the revision-check
// branch adds ~600 chars between submitInspection and updateUnitStatus.
check('submit-strict-unit-status', /submitInspection[\s\S]{0,5500}updateUnitStatus\([\s\S]{0,400}\{\s*strict:\s*true(?:\s*,\s*timeoutMs:\s*\d+)?\s*\}\)/.test(firestore), 'submitInspection passes strict:true to updateUnitStatus (P2)');
check('updateUnitStatus-firestore-error-tracked', /updateUnitStatus[\s\S]{0,500}__lastFirestoreError/.test(firestore), 'updateUnitStatus tracks lastFirestoreError on failure');

// P2: Deterministic defect ID — retry idempotent
check('deterministic-defect-id', firestore.includes('_deterministicDefectId') && /defect_\$\{inspId\}_\$\{itemId\}_r\$\{round\}/.test(firestore), 'createDefectFromItem uses deterministic ID (P2)');
check('createDefectFromItem-uses-deterministic', /createDefectFromItem[\s\S]{0,600}item\.linkedDefectId\s*\|\|\s*_deterministicDefectId\(inspection, item\)/.test(firestore), 'createDefectFromItem prefers linkedDefectId then falls back to deterministic id');

// Save/Submit debug hardening: longer mobile-friendly cloud timeout, strict
// pre-submit cloud save, visible diagnostics, and no legacy base64 persistence.
// 2026-05-18: the strict cloud save for Save & Submit is now performed
// inside submitInspection (via {inspectionOverride}). No pre-save wrapper.
check('submit-save-strict-timeout', /onSubmitConfirm[\s\S]{0,4000}submitInspection\(inspection\.id,\s*\{\s*inspectionOverride:\s*inspection\s*\}\)/.test(inspect), 'Save & Submit performs single authoritative cloud save via submitInspection(inspectionOverride)');
// 2026-05-17: bumped from 45 s → 90 s. LINE WebView's Firestore
// offline-persistence flush has been observed to take 60+ s on a cold
// reconnect. Lower bound is now 60 s (still > the typical 45 s ACK).
check('mobile-save-timeout-60s-min', /CLOUD_SAVE_TIMEOUT_MS\s*=\s*([6-9]\d|\d{3,})000/.test(inspect), 'cloud save timeout is at least 60 s for mobile/WebView Firestore ACK delays');
check('submit-diagnostics-ui', inspect.includes('id="submitDiag"') && inspect.includes('_cloudWriteErrorMessage') && inspect.includes('_isLineInAppBrowser'), 'submit modal shows actionable diagnostics after save/submit errors');
check('firestore-error-diagnostic', firestore.includes('window.__lastFirestoreError') && firestore.includes('firestore/unknown'), 'Firestore write errors are captured for UI diagnostics');
check('legacy-dataurl-stripped', firestore.includes('hadLegacyDataUrl') && /dataUrl:\s*''/.test(firestore) && !firestore.includes('legacyDataUrl'), 'legacy base64 dataUrl is stripped from inspection documents');

// ── 2026-05-18 Intent-aware timeout policy (Codex Save-&-Submit fix) ─────
// Root cause: inner _queueWithTimeout was hard-coded to 10000 ms even in
// strict (Save & Submit) mode. On iPhone LINE WebView a legitimate
// Firestore ACK can take 12–30 s, so the inner 10 s timer would fire and
// strict submit would surface as "firestore/unknown" — even though the
// outer CLOUD_SAVE_TIMEOUT_MS was 90 s. Fix: pass opts.timeoutMs through,
// default strict→60 s (saveInspection), strict→30 s (updateUnitStatus),
// 15 s for defect writes. Diagnostic errors now carry code/where/timeoutMs.

// 1) _queueWithTimeout must emit a structured timeout error (code +
// timeoutLabel + timeoutMs) so the UI can tell our self-timeout apart
// from a real Firestore rejection.
check('queueWithTimeout-structured-error',
  /_queueWithTimeout[\s\S]{0,500}err\.code\s*=\s*['"]firestore\/timeout['"]/.test(firestore)
  && /err\.timeoutLabel\s*=\s*label/.test(firestore)
  && /err\.timeoutMs\s*=\s*ms/.test(firestore),
  '_queueWithTimeout attaches code=firestore/timeout, timeoutLabel, timeoutMs (2026-05-18)');

// 2) saveInspection strict default must be at least 60 s now (was 10 s
// inline; that killed Save & Submit on iPhone LINE).
check('saveInspection-strict-default-60s',
  /saveInspection[\s\S]{0,1500}timeoutMs\s*=\s*Number\(opts\.timeoutMs\)\s*>\s*0[\s\S]{0,200}\?\s*Number\(opts\.timeoutMs\)[\s\S]{0,200}:\s*\(strict\s*\?\s*60000\s*:\s*10000\)/.test(firestore),
  'saveInspection strict default timeout is 60000 ms (non-strict 10000)');

// 3) updateUnitStatus strict default must be at least 30 s.
check('updateUnitStatus-strict-default-30s',
  /updateUnitStatus[\s\S]{0,1500}timeoutMs\s*=\s*Number\(opts\.timeoutMs\)\s*>\s*0[\s\S]{0,200}\?\s*Number\(opts\.timeoutMs\)[\s\S]{0,200}:\s*\(strict\s*\?\s*30000\s*:\s*10000\)/.test(firestore),
  'updateUnitStatus strict default timeout is 30000 ms (non-strict 10000)');

// 4) createDefectFromItem must accept opts.timeoutMs (default 15 s) and
// record __lastFirestoreError with where='createDefectFromItem'.
check('createDefectFromItem-opts-timeoutMs',
  /createDefectFromItem\([\s\S]{0,200}opts\s*=\s*\{\}\)[\s\S]{0,2000}timeoutMs\s*=\s*Number\(opts\.timeoutMs\)\s*>\s*0\s*\?\s*Number\(opts\.timeoutMs\)\s*:\s*15000/.test(firestore),
  'createDefectFromItem accepts opts.timeoutMs (default 15000)');
// 2026-06-16: window widened 3600 → 4600 — the permission-denied self-heal
// (refresh token + retry once) adds ~730 chars between the function anchor and
// the __lastFirestoreError tag. Invariant unchanged: createDefectFromItem must
// still tag where='createDefectFromItem' on failure.
check('createDefectFromItem-where-tag',
  /createDefectFromItem[\s\S]{0,4600}window\.__lastFirestoreError\s*=\s*\{[\s\S]{0,300}where:\s*['"]createDefectFromItem['"]/.test(firestore),
  'createDefectFromItem tags __lastFirestoreError.where');

// 5) submitInspection must thread the long strict budgets through every
// nested write so the inner timeout matches the outer Save & Submit budget.
// Values bumped 2026-05-18 (commit 1ffbf58): defect 20s, inspection 75s,
// unit-status 25s — derived from CLOUD_SUBMIT_TIMEOUT_MS=120000 outer budget
// with parallel defect writes. submitInspection itself is the single
// authoritative cloud save (no pre-save wrapper).
check('submitInspection-passes-defect-timeout',
  /submitInspection[\s\S]{0,4000}createDefectFromItem\(inspection,\s*item,\s*\{\s*timeoutMs:\s*20000\s*\}\)/.test(firestore),
  'submitInspection passes timeoutMs:20000 to createDefectFromItem (parallel writes)');
check('submitInspection-passes-save-timeout',
  /submitInspection[\s\S]{0,5000}saveInspection\(inspection,\s*\{\s*strict:\s*true,\s*timeoutMs:\s*30000\s*\}\)/.test(firestore),
  'submitInspection passes strict:true + timeoutMs:30000 to saveInspection (single authoritative write with mobile cap)');
check('submitInspection-passes-unit-timeout',
  // Distance bound widened 5000 -> 6000 (2026-06-20): the reportToken capability
  // field added inside submitInspection pushed the updateUnitStatus call past the old
  // bound. Keep the bare anchor — the match relies on regex backtracking to the
  // nearest submitInspection mention before the call, which the function decl removes.
  /submitInspection[\s\S]{0,6000}updateUnitStatus\([\s\S]{0,300}\{\s*strict:\s*true,\s*timeoutMs:\s*8000\s*\}\)/.test(firestore),
  'submitInspection passes strict:true + timeoutMs:8000 to updateUnitStatus as best-effort follow-up');

check('firebase-webview-long-polling',
  /FIREBASE_WEBVIEW_UA/.test(config) && /experimentalForceLongPolling:\s*FIREBASE_WEBVIEW_UA/.test(config) && /persistence skipped for iOS\/in-app WebView/.test(config),
  'firebase.js uses long-polling and skips persistence for iOS/in-app WebView');
check('signoff-direct-patch-timeout',
  /signOffInspection[\s\S]{0,2600}sign-off write/.test(firestore) && /where:\s*['"]signOffInspection['"]/.test(firestore),
  'signOffInspection writes a small patch with timeout and diagnostics');
check('unlock-direct-patch-timeout',
  /unlockInspection[\s\S]{0,2200}unlock inspection write/.test(firestore) && /verifiedAfterTimeout/.test(firestore),
  'unlockInspection has timeout plus verify-after-timeout recovery');
// 2026-05-19: replaced user-scalable=no (accessibility regression) with a
// 56 px release strip + pinch-zoom-allowed footer/header. Test now asserts
// that the new structure is in place (and that the old global block is gone).
check('sigpad-footer-protected',
  /id="sigPadBody"/.test(inspect) &&
  /#sigPadFooter\{[^}]*z-index:\s*3/.test(inspect) &&
  /id="sigPadReleaseStrip"/.test(inspect) &&
  /#sigPadReleaseStrip\s*\{[^}]*touch-action:\s*pinch-zoom/.test(inspect) &&
  !/maximum-scale=1\.0[^>]*user-scalable=no/.test(inspect),
  'sig pad has release strip + footer z-index, viewport allows zoom again');

// 6) __lastFirestoreError must include where + timeoutMs everywhere so
// the diagnostic toast can tell the user which call timed out.
check('lastFirestoreError-where-saveInspection',
  /saveInspection[\s\S]{0,2500}window\.__lastFirestoreError\s*=\s*\{[\s\S]{0,400}where:\s*['"]saveInspection['"]/.test(firestore),
  '__lastFirestoreError carries where=saveInspection on failure');
check('lastFirestoreError-where-updateUnitStatus',
  /updateUnitStatus[\s\S]{0,2500}window\.__lastFirestoreError\s*=\s*\{[\s\S]{0,400}where:\s*['"]updateUnitStatus['"]/.test(firestore),
  '__lastFirestoreError carries where=updateUnitStatus on failure');
check('lastFirestoreError-timeoutMs-passthrough',
  /__lastFirestoreError\s*=\s*\{[\s\S]{0,400}timeoutMs:\s*e\s*&&\s*e\.timeoutMs/.test(firestore),
  '__lastFirestoreError propagates the inner timeoutMs from the rejected error');

// 7) Diagnostic UI must render where/code/timeoutMs (not just code).
check('submitDiag-shows-where',
  /_submitDiagnostics[\s\S]{0,2000}lastFirestore\.where/.test(inspect),
  '_submitDiagnostics surfaces lastFirestore.where in the toast');
check('submitDiag-shows-timeoutMs',
  /_submitDiagnostics[\s\S]{0,2000}lastFirestore\.timeoutMs/.test(inspect),
  '_submitDiagnostics surfaces lastFirestore.timeoutMs in the toast');
check('submitDiag-timeout-tip',
  /firestore\/timeout[\s\S]{0,300}Safari|Tip:\s*cloud\s*is\s*slow/.test(inspect),
  '_submitDiagnostics adds a Safari/Chrome tip when code === firestore/timeout');

// 8) Regression guard — strict path must NOT use the legacy hard-coded
// 10 s inline timeout against the inspection write. (If someone reverts
// to "10000, 'inspection write'" this test fails.)
check('no-legacy-10s-inline-inspection-write',
  !/_queueWithTimeout\([\s\S]{0,200}set\([\s\S]{0,200},\s*10000,\s*['"]inspection write['"]/.test(firestore),
  'inspection-write no longer pinned to 10000 ms (must derive from opts)');

// ── 2026-05-19 Budget invariant: outer ≥ worst-case inner stack ──────────
// Each time we tightened an outer timeout, we broke the inner verify-after-
// timeout recovery for the multi-defect path (re-introducing the
// "Sign-off failed" false negative — 4 times in 2 weeks). This block
// parses the actual constants out of inspect.html and firestore.js and
// fails if any outer < sum of worst-case inner.
function _extractInt(re, src, label) {
  const m = src.match(re);
  if (!m) throw new Error('budget parse failed: ' + label + ' not found');
  return parseInt(m[1], 10);
}
let _budgetOk = true, _budgetDetail = '';
try {
  const submitOuter  = _extractInt(/CLOUD_SUBMIT_TIMEOUT_MS\s*=\s*(\d+)/, inspect, 'CLOUD_SUBMIT_TIMEOUT_MS');
  const signoffOuter = _extractInt(/CLOUD_SIGNOFF_TIMEOUT_MS\s*=\s*(\d+)/, inspect, 'CLOUD_SIGNOFF_TIMEOUT_MS');
  const saveOuter    = _extractInt(/CLOUD_SAVE_TIMEOUT_MS\s*=\s*(\d+)/, inspect, 'CLOUD_SAVE_TIMEOUT_MS');

  // Inner — parse from firestore.js submitInspection block
  const submitBlock = firestore.match(/async function submitInspection[\s\S]{0,5000}^\}/m);
  const submitSrc = submitBlock ? submitBlock[0] : firestore;
  const defectInner = _extractInt(/createDefectFromItem\([^)]*timeoutMs:\s*(\d+)/, submitSrc, 'defect timeoutMs');
  const saveInner   = _extractInt(/saveInspection\(inspection,\s*\{\s*strict:\s*true,\s*timeoutMs:\s*(\d+)/, submitSrc, 'submit saveInspection timeoutMs');
  const unitInner   = _extractInt(/updateUnitStatus\([\s\S]{0,400}timeoutMs:\s*(\d+)/, submitSrc, 'updateUnitStatus timeoutMs');

  // sign-off inner — parse from signOffInspection block
  const signoffBlock = firestore.match(/async function signOffInspection[\s\S]{0,4000}^\}/m);
  const signoffSrc = signoffBlock ? signoffBlock[0] : firestore;
  const signoffInner = _extractInt(/_queueWithTimeout\([\s\S]{0,200},\s*(\d+),\s*['"]sign-off write['"]/, signoffSrc, 'sign-off inner');

  // Verify-read inner (getInspectionById)
  const verifyInner = _extractInt(/_queueWithTimeout\([\s\S]{0,200},\s*(\d+),\s*['"]inspection read['"]/, firestore, 'inspection read');

  const submitWorst  = defectInner + saveInner + verifyInner + unitInner;
  const signoffWorst = signoffInner + verifyInner;
  _budgetDetail = `submit outer=${submitOuter} inner-stack=${submitWorst} (defect ${defectInner} + save ${saveInner} + verify ${verifyInner} + unit ${unitInner}); ` +
                  `sign-off outer=${signoffOuter} inner-stack=${signoffWorst} (signoff ${signoffInner} + verify ${verifyInner}); ` +
                  `save outer=${saveOuter}`;
  _budgetOk = submitOuter >= submitWorst && signoffOuter >= signoffWorst && saveOuter >= saveInner;
} catch (e) {
  _budgetOk = false;
  _budgetDetail = 'parse error: ' + e.message;
}
check('outer-budget-covers-inner-stack', _budgetOk,
  'CLOUD_*_TIMEOUT_MS must be ≥ worst-case inner-timeout sum so verify-after-timeout recovery can run. ' + _budgetDetail);


// 2026-05-25: Responsible for Rectification must survive Save/Submit and be copied to linked defects.
check('repairAssignee-preserved-through-cloud-merge',
  /mutableMetaFields[\s\S]{0,220}repairAssignee/.test(firestore),
  'submitInspection replays repairAssignee when cloud draftRevision is newer');
check('repairAssignee-defect-propagation',
  /assignedTo:\s*inspection\.repairAssignee/.test(firestore) && /repairAssignee:\s*inspection\.repairAssignee/.test(firestore),
  'createDefectFromItem copies inspection.repairAssignee to linked defects');
check('submitted-inspection-public-viewer-flag',
  /publicViewer:\s*true/.test(firestore) && /publicViewerEnabledAt/.test(firestore),
  'submitInspection enables public viewer metadata for QR read-only links');
let failed = 0;
for (const result of results) {
  if (!result.ok) failed += 1;
  console.log(`${result.ok ? 'PASS' : 'FAIL'}: ${result.id}: ${result.message}`);
}
console.log(`\n${results.length} checks - ${results.length - failed} passed, ${failed} failed`);
if (failed) process.exit(1);
