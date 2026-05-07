// ============================================================
//  Firebase Storage - Core v3.1 MVP
//  Source of truth: storagePath. downloadUrl is a cache only.
// ============================================================

const MAX_PHOTO_WIDTH = 960;
const JPEG_QUALITY = 0.72;
const MAX_PHOTOS_ITEM = 5;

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
      return _photoPayload({
        photoId,
        photoType,
        storagePath,
        downloadUrl,
        name: file.name,
        sizeBytes: resized.blob.size
      });
    } catch (e) {
      console.warn('uploadPhoto Firebase failed:', e.message);
    }
  }

  // Upload failed and Firebase is unavailable.
  // Return empty downloadUrl — DO NOT store base64 dataUrl here as it can
  // overflow the Firestore 1 MiB document limit when multiple items fail.
  // The caller (handlePhoto) retains a blob-URL preview for the current session.
  return _photoPayload({
    photoId,
    photoType,
    storagePath: '',
    downloadUrl: '',      // no cloud URL — blob preview managed by caller
    name: file.name,
    sizeBytes: resized.blob.size,
    local: true,
    uploadFailed: true
  });
}

async function uploadSignature(blobOrFile, inspectionId, context = {}) {
  const photoId = context.photoId || _uid('sig');
  const projectId = context.projectId || 'default-project';
  const unitId = context.unitId || 'unknown-unit';
  const signatureRole = context.signatureRole === 'staff' ? 'staff' : 'owner';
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

function _photoPayload({ photoId, photoType, storagePath, downloadUrl, name, sizeBytes, local = false, uploadFailed = false }) {
  const addedAt = new Date().toISOString();
  const addedBy = typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID
    ? PUBLIC_USER_ID
    : auth && auth.currentUser ? auth.currentUser.uid : 'local-user';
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
    uploadFailed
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
