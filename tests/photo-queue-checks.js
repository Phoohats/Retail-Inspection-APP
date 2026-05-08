'use strict';

const fs = require('fs');
const path = require('path');

const inspect = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
const firestore = fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'firestore.js'), 'utf8');
const storage = fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'storage.js'), 'utf8');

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
check('render-pending-no-broken-img', inspect.includes('Upload pending<br>Retake if needed'), 'renderPhotoGrid shows a pending placeholder instead of an empty broken image');

check('queue-photo-retry-branch', firestore.includes("op.type === 'photo_retry'"), 'processPendingQueue handles photo_retry');
check('queue-upload-photo', firestore.includes('const uploaded = await uploadPhoto(file, op.inspectionId, op.itemId'), 'photo_retry uploads the cached file to Storage');
check('queue-patch-inspection', firestore.includes('Pending photo placeholder not found') && firestore.includes('items: nextItems'), 'photo_retry patches the inspection item photo after upload');
check('queue-no-silent-drop', firestore.includes('Unknown queue operation'), 'unknown queue operations no longer get silently processed');
check('queue-keeps-evidence', firestore.includes("op.type === 'photo_retry') remaining.push(op)"), 'photo_retry evidence is not dropped after five retries');

check('save-timeout', inspect.includes("withTimeout(saveInspection(inspection), 12000, 'save draft')"), 'saveDraft has a UI timeout');
check('submit-timeout', inspect.includes("withTimeout(submitInspection(inspection.id), 15000, 'submit')"), 'submitCurrentInspection has a submit timeout');
check('commit-refresh', inspect.includes("withTimeout(submitInspection(inspection.id), 15000, 'submit before commit')") && inspect.includes('_openSignOffDialog();'), 'Commit from draft submits with id and refreshes before opening sign-off');
check('commit-save-timeout', inspect.includes("withTimeout(saveInspection(inspection), 12000, 'save before commit')"), 'openSignOff (Commit) wraps saveInspection in withTimeout');
check('commit-reload-timeout', inspect.includes("withTimeout(getInspectionById(inspection.id), 10000, 'reload inspection')"), 'openSignOff reloads inspection with timeout before sign-off dialog');

// Delete-pending photo must also remove the IndexedDB blob — otherwise stale
// blobs accumulate and a re-uploaded photo with the same id could collide.
check('delete-removes-idb-blob', inspect.includes('removePendingPhotoBlob(removed.photoId)'), 'removeItemPhoto removes the IndexedDB blob for pending photos');

// Print: pending photos must NOT render <img> with empty src (broken image).
// Must show explicit "upload pending" placeholder instead.
check('print-pending-placeholder', inspect.includes('upload pending') && inspect.includes('pd-photo-card'), 'printPhotoStrip renders an "upload pending" placeholder when no src is available');
check('print-no-broken-img', /printPhotoStrip[\s\S]{0,2000}?if\s*\(!src\)/.test(inspect), 'printPhotoStrip guards against rendering an <img> with an empty src');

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
check('print-pending-confirm', inspect.includes('_countPendingPhotos') && inspect.includes('upload pending') && /confirm\([\s\S]{0,200}อัปโหลดไม่เสร็จ/.test(inspect), 'printOrShare confirms before printing if any photo is still pending');

let failed = 0;
for (const result of results) {
  if (!result.ok) failed += 1;
  console.log(`${result.ok ? 'PASS' : 'FAIL'}: ${result.id}: ${result.message}`);
}
console.log(`\n${results.length} checks - ${results.length - failed} passed, ${failed} failed`);
if (failed) process.exit(1);
