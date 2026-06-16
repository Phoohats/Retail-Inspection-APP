// ============================================================
//  Firebase Storage - Core v3.1 MVP
//  Source of truth: storagePath. downloadUrl is a cache only.
// ============================================================

const MAX_PHOTO_WIDTH = 960;
const JPEG_QUALITY = 0.72;
// Phase 3b — per-unit floor-plan image. Plans carry fine lines/text that pins
// are placed against, so they need more detail than evidence photos: a wider
// cap + higher quality. Kept well under the 5 MiB validImage Storage cap.
const MAX_PLAN_WIDTH = 1600;
const PLAN_JPEG_QUALITY = 0.85;
// Mirror the storage.rules validImage cap so the user gets a clear message
// BEFORE a doomed upload instead of a raw storage/unauthorized.
const MAX_PLAN_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS_ITEM = 5;
// 2026-06-03 — per defect sub-point photo cap. "Unlimited" was rejected as
// unrealistic; a single defect point rarely needs more than ~6 shots
// (wide + close + before/after + an angle). Tune here if needed:
//   3 = strict / 5 = same as item-level / 6 = default / 8 = generous.
const MAX_PHOTOS_POINT = 6;
const PHOTO_BLOB_DB = 'retail_inspection_photo_blobs_v1';
const PHOTO_BLOB_STORE = 'photoBlobs';

async function uploadPhoto(file, inspectionId, itemId, context = {}) {
  const photoId = context.photoId || _uid('photo');
  const projectId = context.projectId || 'default-project';
  const unitId = context.unitId || context.roomId || 'unknown-unit';
  const safeItemId = itemId || 'general';
  const photoType = context.photoType || (safeItemId === 'general' ? 'general' : 'inspection');
  // 2026-06-16 — orgId-in-path (mirror plans/reports/exports). The legacy
  // inspections/{projectId}/... rule gated org via firestore.get(inspection),
  // which DENIES for every NON-developer caller in this project (developers were
  // masked by the isDeveloper() short-circuit, so it had never run on a non-bypass
  // path) → genuine non-dev tenants could never upload an evidence photo. Moving
  // orgId into the path lets the rule gate on canonicalOrg(orgId)==callerOrg()
  // with NO firestore.get. orgId source: the caller passes the inspection's
  // stamped org; fall back to the synchronous claim.
  const orgId = context.orgId || (typeof _currentOrgId === 'function' ? (_currentOrgId() || '') : '');
  // Fail fast on a missing org (mirror uploadPlanImage's plan/no-org guard) so a
  // cold-open empty org degrades to a queued retry with a clear code, not an
  // opaque unauthorized after a wasted resize.
  if (!orgId) {
    if (typeof window !== 'undefined') {
      window.__lastStorageError = { code: 'storage/no-org', message: 'organizationId missing at photo upload', at: new Date().toISOString() };
    }
    return _photoPayload({
      photoId, photoType, storagePath: '', downloadUrl: '',
      name: file.name, sizeBytes: (file && file.size) || 0,
      local: true, uploadFailed: true, errorCode: 'storage/no-org'
    });
  }
  const resized = await _resizeImage(file, MAX_PHOTO_WIDTH, JPEG_QUALITY);
  const ext = _extensionFromType(resized.blob.type) || 'jpg';
  const storagePath = `inspections/${orgId}/${projectId}/${unitId}/${inspectionId}/${safeItemId}/${photoId}.${ext}`;

  if (USE_FIREBASE && storage) {
    try {
      const ref = storage.ref(storagePath);
      const snap = await ref.put(resized.blob, {
        contentType: resized.blob.type || 'image/jpeg',
        customMetadata: {
          photoId,
          photoType,
          orgId,
          projectId,
          unitId,
          inspectionId,
          itemId: safeItemId
        }
      });
      const downloadUrl = await snap.ref.getDownloadURL();
      // Clear any previous diagnostic so we don't keep showing a stale error
      if (typeof window !== 'undefined') window.__lastStorageError = null;
      return _photoPayload({
        photoId,
        photoType,
        storagePath,
        downloadUrl,
        name: file.name,
        sizeBytes: resized.blob.size
      });
    } catch (e) {
      // Surface the real error code so the UI / DevTools can self-diagnose
      // (storage/unauthorized → rules not deployed; storage/unknown → bucket
      // mismatch; storage/retry-limit-exceeded → network).
      const code = e && e.code ? String(e.code) : 'storage/unknown';
      const bucket = (storage && storage.app && storage.app.options && storage.app.options.storageBucket) || '';
      console.warn(`[uploadPhoto] code=${code} bucket=${bucket} message=${e && e.message ? e.message : ''}`);
      if (typeof window !== 'undefined') {
        window.__lastStorageError = { code, message: e && e.message ? e.message : '', bucket, at: new Date().toISOString() };
      }
      return _photoPayload({
        photoId,
        photoType,
        storagePath: '',
        downloadUrl: '',
        name: file.name,
        sizeBytes: resized.blob.size,
        local: true,
        uploadFailed: true,
        errorCode: code
      });
    }
  }

  // Firebase SDK not available at all (e.g. localStorage fallback mode).
  return _photoPayload({
    photoId,
    photoType,
    storagePath: '',
    downloadUrl: '',
    name: file.name,
    sizeBytes: resized.blob.size,
    local: true,
    uploadFailed: true,
    errorCode: 'storage/no-sdk'
  });
}

// Test/UI hook — never throws, returns a structured diagnostic.
async function uploadPhotoDiagnostic(file, inspectionId, itemId, context = {}) {
  try {
    const result = await uploadPhoto(file, inspectionId, itemId, context);
    if (result.uploadFailed) {
      const last = (typeof window !== 'undefined' && window.__lastStorageError) || {};
      return { ok: false, code: result.errorCode || last.code || 'storage/unknown', message: last.message || '', bucket: last.bucket || '' };
    }
    return { ok: true, storagePath: result.storagePath, downloadUrl: result.downloadUrl };
  } catch (e) {
    return { ok: false, code: (e && e.code) || 'storage/throw', message: (e && e.message) || '' };
  }
}

// Storage rule keys plan tenant isolation on orgId-in-path (no firestore.get):
//   plans/{orgId}/{projectId}/{unitId}/{fileName}
// A stable fileName keeps ONE image per unit (re-upload overwrites). orgId MUST
// be the caller's canonical organizationId claim (== callerOrg() in the rule),
// or the write is denied. Pure + side-effect-free so it is unit-testable.
function _planStoragePath(orgId, projectId, unitId, floorId) {
  // orgId is the trusted canonical claim and must match callerOrg() exactly, so
  // it is NOT rewritten. projectId/unitId/floorId can come from URL params or
  // user input, so sanitize them to safe object-name segments (mirror the
  // signatureRole sanitizer). Phase 3d: per-floor filename ({floorId}.jpg) so a
  // unit can hold several plans; defaults to 'plan' for the legacy single plan.
  const safe = (s, fallback) => String(s || fallback).replace(/[^A-Za-z0-9_-]/g, '_');
  return `plans/${orgId}/${safe(projectId, 'default-project')}/${safe(unitId, 'unknown-unit')}/${safe(floorId, 'plan')}.jpg`;
}

// Phase 3b — upload a unit's floor-plan image. Mirrors uploadPhoto (resize →
// put → getDownloadURL → degrade-graceful payload) but writes to the plans/
// path and persists width/height so Phase 3c can map pin coords (0–1) → pixels.
async function uploadPlanImage(file, context = {}) {
  const orgId = context.orgId || '';
  const projectId = context.projectId || 'default-project';
  const unitId = context.unitId || context.roomId || 'unknown-unit';
  const planId = context.planId || _uid('plan');
  const floorId = context.floorId || 'plan'; // Phase 3d — per-floor file segment

  // Fail fast WITHOUT resizing if orgId is missing — the path can't satisfy the
  // rule, so there is nothing to attempt. (Also keeps this branch testable.)
  if (!orgId) {
    return _planPayload({
      planId, storagePath: '', downloadUrl: '', width: 0, height: 0,
      sizeBytes: file && file.size ? file.size : 0,
      local: true, uploadFailed: true, errorCode: 'plan/no-org'
    });
  }

  // accept="image/*" is only a dialog hint — enforce the type so a non-image
  // gets a clear message instead of a canvas decode error mid-flow.
  if (!file || !/^image\//.test(file.type || '')) {
    return _planPayload({
      planId, storagePath: '', downloadUrl: '', width: 0, height: 0,
      sizeBytes: file && file.size ? file.size : 0,
      local: true, uploadFailed: true, errorCode: 'plan/not-image'
    });
  }

  // _resizeImage rejects on a corrupt/undecodable file — keep this function's
  // never-throws contract by converting that into a degrade-graceful payload.
  let resized;
  try {
    resized = await _resizeImage(file, MAX_PLAN_WIDTH, PLAN_JPEG_QUALITY);
  } catch (e) {
    return _planPayload({
      planId, storagePath: '', downloadUrl: '', width: 0, height: 0,
      sizeBytes: file.size || 0,
      local: true, uploadFailed: true, errorCode: 'plan/decode-failed'
    });
  }

  // Pre-flight the 5 MiB Storage cap so the user isn't told "unauthorized" by
  // the rule after waiting for a doomed upload.
  if (resized.blob.size > MAX_PLAN_BYTES) {
    return _planPayload({
      planId, storagePath: '', downloadUrl: '',
      width: resized.width, height: resized.height, sizeBytes: resized.blob.size,
      local: true, uploadFailed: true, errorCode: 'plan/too-large'
    });
  }

  const storagePath = _planStoragePath(orgId, projectId, unitId, floorId);

  if (USE_FIREBASE && storage) {
    try {
      const ref = storage.ref(storagePath);
      const snap = await ref.put(resized.blob, {
        contentType: resized.blob.type || 'image/jpeg',
        customMetadata: { planId, photoType: 'plan', orgId, projectId, unitId, floorId }
      });
      const downloadUrl = await snap.ref.getDownloadURL();
      if (typeof window !== 'undefined') window.__lastStorageError = null;
      return _planPayload({
        planId, storagePath, downloadUrl,
        width: resized.width, height: resized.height, sizeBytes: resized.blob.size
      });
    } catch (e) {
      const code = e && e.code ? String(e.code) : 'storage/unknown';
      const bucket = (storage && storage.app && storage.app.options && storage.app.options.storageBucket) || '';
      console.warn(`[uploadPlanImage] code=${code} bucket=${bucket} message=${e && e.message ? e.message : ''}`);
      if (typeof window !== 'undefined') {
        window.__lastStorageError = { code, message: e && e.message ? e.message : '', bucket, at: new Date().toISOString() };
      }
      return _planPayload({
        planId, storagePath: '', downloadUrl: '',
        width: resized.width, height: resized.height, sizeBytes: resized.blob.size,
        local: true, uploadFailed: true, errorCode: code
      });
    }
  }

  return _planPayload({
    planId, storagePath: '', downloadUrl: '',
    width: resized.width, height: resized.height, sizeBytes: resized.blob.size,
    local: true, uploadFailed: true, errorCode: 'storage/no-sdk'
  });
}

function _planPayload({ planId, storagePath, downloadUrl, width, height, sizeBytes, local = false, uploadFailed = false, errorCode = '' }) {
  const addedAt = new Date().toISOString();
  // AUTH-FIRST attribution — same rule as _photoPayload / firestore _currentUid.
  const addedBy = (auth && auth.currentUser && auth.currentUser.uid)
    ? auth.currentUser.uid
    : (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID ? PUBLIC_USER_ID : 'local-user');
  return {
    planId, storagePath, downloadUrl,
    width: width || 0, height: height || 0,
    sizeBytes: sizeBytes || 0,
    addedAt, addedBy, local, uploadFailed, errorCode
  };
}

async function uploadSignature(blobOrFile, inspectionId, context = {}) {
  const photoId = context.photoId || _uid('sig');
  const projectId = context.projectId || 'default-project';
  const unitId = context.unitId || 'unknown-unit';
  const rawRole = String(context.signatureRole || 'owner');
  const signatureRole = rawRole.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'owner';
  const storagePath = `signatures/${projectId}/${unitId}/${inspectionId}/${signatureRole}_${photoId}.png`;

  if (USE_FIREBASE && storage) {
    try {
      const ref = storage.ref(storagePath);
      const snap = await ref.put(blobOrFile, {
        contentType: 'image/png',
        customMetadata: { photoId, photoType: 'signature', signatureRole, projectId, unitId, inspectionId }
      });
      const downloadUrl = await snap.ref.getDownloadURL();
      return _photoPayload({
        photoId,
        photoType: 'signature',
        storagePath,
        downloadUrl,
        name: `${signatureRole}_signature.png`,
        sizeBytes: blobOrFile.size || 0
      });
    } catch (e) {
      console.warn('uploadSignature Firebase failed:', e.message);
    }
  }

  return _photoPayload({
    photoId,
    photoType: 'signature',
    storagePath: '',
    downloadUrl: context.fallbackDataUrl || '',
    name: `${signatureRole}_signature.png`,
    sizeBytes: blobOrFile.size || 0,
    local: true
  });
}

async function refreshDownloadUrl(storagePath) {
  if (!storagePath || !USE_FIREBASE || !storage) return '';
  try {
    return await storage.ref(storagePath).getDownloadURL();
  } catch (e) {
    console.warn('refreshDownloadUrl:', e.message);
    return '';
  }
}

async function deletePhoto(storagePath) {
  console.warn('Client-side photo delete is disabled by Core v3.1. Archive/delete through a controlled workflow.');
  return false;
}

function _photoPayload({ photoId, photoType, storagePath, downloadUrl, name, sizeBytes, local = false, uploadFailed = false, errorCode = '' }) {
  const addedAt = new Date().toISOString();
  // AUTH-FIRST (same rule as firestore.js _currentUid): attribute the photo to
  // the real signed-in uid, not the public-link fallback. PUBLIC_USER_ID is
  // only for genuine no-auth local use.
  const addedBy = (auth && auth.currentUser && auth.currentUser.uid)
    ? auth.currentUser.uid
    : (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID ? PUBLIC_USER_ID : 'local-user');
  return {
    photoId,
    photoType,
    storagePath,
    path: storagePath,
    downloadUrl,
    url: downloadUrl,
    downloadUrlUpdatedAt: addedAt,
    name,
    sizeBytes,
    size: sizeBytes,
    addedAt,
    addedBy,
    local,
    uploadFailed,
    errorCode
  };
}

function _extensionFromType(type) {
  if (type === 'image/png') return 'png';
  if (type === 'image/webp') return 'webp';
  return 'jpg';
}

function _resizeImage(file, maxWidth, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = ev => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > maxWidth) { h = Math.round(h * maxWidth / w); w = maxWidth; }

        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.toBlob(blob => resolve({ blob, dataUrl, width: w, height: h }), 'image/jpeg', quality);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function _uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function _openPhotoBlobDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PHOTO_BLOB_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PHOTO_BLOB_STORE)) {
        db.createObjectStore(PHOTO_BLOB_STORE, { keyPath: 'photoId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function _idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function _idbTxDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

async function cachePendingPhotoBlob(photoId, file, meta = {}) {
  if (!photoId || !file) return false;
  const db = await _openPhotoBlobDb();
  if (!db) return false;
  try {
    const blob = file instanceof Blob
      ? file
      : new Blob([file], { type: file.type || meta.type || 'image/jpeg' });
    const tx = db.transaction(PHOTO_BLOB_STORE, 'readwrite');
    tx.objectStore(PHOTO_BLOB_STORE).put({
      photoId,
      blob,
      name: file.name || meta.name || `${photoId}.jpg`,
      type: file.type || blob.type || meta.type || 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
      meta,
      savedAt: new Date().toISOString()
    });
    await _idbTxDone(tx);
    return true;
  } catch (e) {
    console.warn('cachePendingPhotoBlob:', e.message);
    return false;
  } finally {
    db.close();
  }
}

async function getPendingPhotoRecord(photoId) {
  const db = await _openPhotoBlobDb();
  if (!db) return null;
  try {
    const tx = db.transaction(PHOTO_BLOB_STORE, 'readonly');
    const record = await _idbRequest(tx.objectStore(PHOTO_BLOB_STORE).get(photoId));
    db.close();
    return record || null;
  } catch (e) {
    db.close();
    console.warn('getPendingPhotoRecord:', e.message);
    return null;
  }
}

async function getPendingPhotoFile(photoId) {
  const record = await getPendingPhotoRecord(photoId);
  if (!record || !record.blob) return null;
  const name = record.name || `${photoId}.jpg`;
  const type = record.type || record.blob.type || 'image/jpeg';
  if (typeof File === 'function') {
    return new File([record.blob], name, { type, lastModified: record.lastModified || Date.now() });
  }
  const blob = new Blob([record.blob], { type });
  blob.name = name;
  return blob;
}

async function getPendingPhotoObjectUrl(photoId) {
  const record = await getPendingPhotoRecord(photoId);
  if (!record || !record.blob || typeof URL === 'undefined') return '';
  return URL.createObjectURL(record.blob);
}

async function removePendingPhotoBlob(photoId) {
  const db = await _openPhotoBlobDb();
  if (!db) return false;
  try {
    const tx = db.transaction(PHOTO_BLOB_STORE, 'readwrite');
    tx.objectStore(PHOTO_BLOB_STORE).delete(photoId);
    await _idbTxDone(tx);
    return true;
  } catch (e) {
    console.warn('removePendingPhotoBlob:', e.message);
    return false;
  } finally {
    db.close();
  }
}

if (typeof window !== 'undefined') {
  Object.assign(window, {
    cachePendingPhotoBlob,
    getPendingPhotoRecord,
    getPendingPhotoFile,
    getPendingPhotoObjectUrl,
    removePendingPhotoBlob,
    uploadPhotoDiagnostic,
    uploadPlanImage
  });
}
