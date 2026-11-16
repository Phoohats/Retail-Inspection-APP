// ============================================================
//  Phase 2B-2 harden (Codex fix-then-ship) — testable photo fetch loop.
//
//  The export must embed evidence photos but must NOT crash the 512MiB
//  function on a hostile/large inspection. All the impure dependencies
//  (Storage `bucket`, `sharp`) are INJECTED so the whole loop is unit-
//  testable with fakes — that closes the "allow path has no test that
//  invokes it" gap (oversized photo must never call download()).
//
//  Workload caps (from EXPORT_CAPS), in the order they fire per ref:
//   1. maxAttemptedRefs — hard ceiling on refs we even touch (getMetadata/
//      download). Bounds Storage work regardless of how many get skipped.
//   2. maxPhotos / maxTotalRawBytes — stop once enough is embedded.
//   3. Pre-download SIZE gate from object metadata — skip an oversized
//      original WITHOUT pulling it into memory. FAIL-CLOSED: if metadata is
//      unavailable/garbage we skip+count rather than download an unknown-size
//      blob (the whole point is never to buffer something we can't bound).
//   4. Post-download byte caps — safety net for stale "present but wrong"
//      metadata (metadata said small, bytes came back large).
// ============================================================
'use strict';

const { EXPORT_CAPS, shouldSkipBySize, isUnsafeContentEncoding } = require('./inspectionExportAccess');

// Download + downscale every non-pending, unique photo to a jpeg buffer.
// opts: { points, bucket, sharp, caps?, onWarn? }
//   points  — model.points (each may have .photos: [{ photoId, storagePath, pendingUpload }])
//   bucket  — admin.storage().bucket()-like: bucket.file(path).getMetadata()/.download()
//   sharp   — the sharp factory
//   caps    — defaults to EXPORT_CAPS
//   onWarn  — (photoId, message) called when a single photo is dropped by error
// → { images, skippedPhotos, totalRawBytes, capHit, attempted }
async function fetchPhotoBuffers(opts) {
  opts = opts || {};
  const points = Array.isArray(opts.points) ? opts.points : [];
  const bucket = opts.bucket;
  const sharp = opts.sharp;
  const caps = opts.caps || EXPORT_CAPS;
  const onWarn = typeof opts.onWarn === 'function' ? opts.onWarn : function () {};
  const isAllowedPath = typeof opts.isAllowedPath === 'function' ? opts.isAllowedPath : null;

  const images = {};
  const seen = {};
  let skippedPhotos = 0;
  let totalRawBytes = 0;
  let attempted = 0;
  let capHit = false;

  for (const p of points) {
    for (const ref of (p.photos || [])) {
      if (ref.pendingUpload || !ref.storagePath || seen[ref.photoId]) continue;
      seen[ref.photoId] = true;
      // VERIFY-001 (2026-11-16) — never read a path outside this org + room
      // (the admin SDK ignores storage.rules). Production always passes it.
      if (isAllowedPath && !isAllowedPath(ref.storagePath)) {
        skippedPhotos++; onWarn(ref.photoId, 'path outside this org/room'); continue;
      }

      // (1) Attempted-refs ceiling — stop touching Storage past this many refs.
      if (attempted >= caps.maxAttemptedRefs) { skippedPhotos++; capHit = true; continue; }
      // (2) Embedded count / running-total ceilings.
      if (Object.keys(images).length >= caps.maxPhotos
          || totalRawBytes >= caps.maxTotalRawBytes) { skippedPhotos++; capHit = true; continue; }

      attempted++;
      try {
        // (3) Pre-download size gate from metadata — fail CLOSED if unavailable.
        let metaBytes = NaN;
        let metaOk = false;
        let encoding;
        try {
          const [meta] = await bucket.file(ref.storagePath).getMetadata();
          metaBytes = Number(meta && meta.size);
          encoding = meta && meta.contentEncoding;
          metaOk = Number.isFinite(metaBytes) && metaBytes >= 0;
        } catch (e) {
          metaOk = false;
        }
        // Skip if size is unknowable OR the object is compressed: download()
        // auto-decompresses (decompress:true), so a gzip object's small stored
        // size would NOT bound the decoded bytes buffered into memory.
        if (!metaOk || isUnsafeContentEncoding(encoding)) {
          // Cannot bound this object's in-memory size → never pull it in.
          skippedPhotos++; capHit = true; continue;
        }
        if (shouldSkipBySize(metaBytes, totalRawBytes, caps)) {
          skippedPhotos++; capHit = true; continue;
        }

        const [raw] = await bucket.file(ref.storagePath).download();
        // (4) Post-download byte caps — safety net for stale/wrong metadata.
        if (raw.length > caps.maxPhotoBytes) { skippedPhotos++; capHit = true; continue; }
        if (totalRawBytes + raw.length > caps.maxTotalRawBytes) { skippedPhotos++; capHit = true; continue; }
        totalRawBytes += raw.length;

        const jpeg = await sharp(raw)
          .rotate()                                  // honour EXIF orientation
          .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 70 })
          .toBuffer();
        images[ref.photoId] = { buffer: jpeg, extension: 'jpeg' };
      } catch (e) {
        // A single unreadable/undecodable photo must not fail the export.
        skippedPhotos++;
        onWarn(ref.photoId, e && e.message);
      }
    }
  }

  return { images, skippedPhotos, totalRawBytes, capHit, attempted };
}

module.exports = { fetchPhotoBuffers: fetchPhotoBuffers };
