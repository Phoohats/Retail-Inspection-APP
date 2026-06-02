// ============================================================
//  Firebase Storage - Core v3.1 MVP
//  Source of truth: storagePath. downloadUrl is a cache only.
// ============================================================

const MAX_PHOTO_WIDTH = 960;
const JPEG_QUALITY = 0.72;
const MAX_PHOTOS_ITEM = 5;
// 2026-06-03 — per defect sub-point photo cap. "Unlimited" was rejected as
// unrealistic; a single defect point rarely needs more than ~6 shots
// (wide + close + before/after + an angle). Tune here if needed:
//   3 = strict / 5 = same as item-level / 6 = default / 8 = generous.
const MAX_PHOTOS_POINT = 6;
const PHOTO_BLOB_DB = 'retail_inspection_photo_blobs_v1';
const PHOTO_BLOB_STORE = 'photoBlobs';

async function uploadPhoto(file, inspectionId, itemId, context = {}) {
  const resized = await _resizeImage(file, MAX_PHOTO_WIDTH, JPEG_QUALITY);
  const photoId = context.photoId || _uid('photo');
  const projectId = context.projectId || 'default-project';
  const unitId = context.unitId || context.roomId || 'unknown-unit';
  const safeItemId = itemId || 'general';
  const photoType = context.photoType || (safeItemId === 'general' ? 'general' : 'inspection');
  const ext = _extensionFromType(resized.blob.type) || 'jpg';
  const storagePath = `inspections/${projectId}/${unitId}/${inspectionId}/${safeItemId}/${photoId}.${ext}`;

  if (USE_FIREBASE && storage) {
    try {
      const ref = storage.ref(storagePath);
      const snap = await ref.put(resized.blob, {
        contentType: resized.blob.type || 'image/jpeg',
        customMetadata: {
          photoId,
          photoType,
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
    uploadPhotoDiagnostic
  });
}
