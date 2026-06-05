// ============================================================
//  Phase 2B-2 (Codex NO-GO fix) — PURE export access policy + caps.
//  No Firebase, no sharp, no network — so the allow/deny matrix and the
//  workload caps are unit-testable in plain node without the emulator.
//
//  The Excel export contains evidence photos + full inspection detail, so
//  it is NOT for every signed-in user: developer, OR a same-org caller
//  whose role is admin/manager/inspector. viewer/contractor are denied.
//
//  Tenant comparison canonicalizes BOTH sides (legacy alias bug fix):
//  token org `org_anvinest` vs doc org `org_anvinest_001` is the SAME
//  tenant once canonicalized, so the export must be allowed.
// ============================================================
'use strict';

const EXPORT_ROLES = ['admin', 'manager', 'inspector'];

// Conservative caps for a 512MiB Cloud Function. Exceeding any cap skips
// the extra photo gracefully (counted, never fatal — HEIC/oversized/etc.
// stay degrade-graceful).
const EXPORT_CAPS = {
  maxPhotos: 60,                       // max photos embedded per export
  maxPhotoBytes: 8 * 1024 * 1024,      // skip a single raw photo larger than this
  maxTotalRawBytes: 120 * 1024 * 1024, // stop downloading once this much raw is processed
  maxAttemptedRefs: 200,               // hard ceiling on photo refs we even TOUCH (getMetadata/
                                       // download) — bounds Storage work so a doc with thousands
                                       // of refs (or many oversized/skipped ones that never grow
                                       // `images`) can't fan out unbounded calls. > maxPhotos so a
                                       // run with some skips can still reach maxPhotos embedded.
};

// Decide whether this caller may export this inspection.
// canonicalize: inject the real canonicalOrgId (alias-aware). Defaults to
// identity so the function is pure/testable with a stub.
// → { allowed, canonicalOrg, code?, reason? }
function resolveExportAccess(opts) {
  opts = opts || {};
  const canon = typeof opts.canonicalize === 'function' ? opts.canonicalize : function (x) { return x; };
  const callerOrg = canon(opts.tokenOrg || '');
  const inspectionOrg = canon(opts.inspectionOrg || '');
  const isDeveloper = !!opts.isDeveloper;
  const role = String(opts.tokenRole || '');

  // Developer (platform admin) bypasses tenant + role — existing semantics.
  if (isDeveloper) {
    return { allowed: true, canonicalOrg: inspectionOrg || callerOrg };
  }
  // Same tenant (canonicalized both sides).
  if (!callerOrg || !inspectionOrg || callerOrg !== inspectionOrg) {
    return { allowed: false, code: 'permission-denied', reason: 'Cross-tenant export blocked.' };
  }
  // Role gate — export exposes evidence photos + full detail.
  if (EXPORT_ROLES.indexOf(role) === -1) {
    return { allowed: false, code: 'permission-denied',
      reason: 'Export requires inspector, manager, or admin.' };
  }
  return { allowed: true, canonicalOrg: inspectionOrg };
}

// Pre-download count cap: keep only the first `maxPhotos` photo refs across
// all points (byte caps are enforced at download time in the orchestrator).
// → { kept: [photoId...], skipped: number }
function selectPhotosWithinCount(photoIds, maxPhotos) {
  const cap = (typeof maxPhotos === 'number' && maxPhotos >= 0) ? maxPhotos : EXPORT_CAPS.maxPhotos;
  const list = Array.isArray(photoIds) ? photoIds : [];
  return { kept: list.slice(0, cap), skipped: Math.max(0, list.length - cap) };
}

// Pre-download size gate: decide from the Storage object's metadata `size`
// alone whether to skip a photo BEFORE downloading it — keeps an oversized
// original out of the 512MiB function's memory instead of pulling it in only
// to reject it. `sizeBytes` comes from getMetadata().size (a string of bytes).
// If it is not a finite, non-negative number (metadata missing/unreliable),
// returns false so the caller falls back to the post-download byte caps.
// → true = skip this photo without downloading.
function shouldSkipBySize(sizeBytes, totalRawBytes, caps) {
  const c = caps || EXPORT_CAPS;
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size < 0) return false;
  if (size > c.maxPhotoBytes) return true;
  const running = Number(totalRawBytes);
  const used = Number.isFinite(running) && running > 0 ? running : 0;
  if (used + size > c.maxTotalRawBytes) return true;
  return false;
}

// A Storage object served with a compressing contentEncoding (e.g. gzip) is
// auto-decompressed by download() — createReadStream defaults decompress:true
// (@google-cloud/storage file.js:1009). So its stored/metadata `size` does NOT
// bound the bytes buffered into memory: a tiny gzip object can gunzip to a huge
// buffer (a gzip bomb) and defeat the pre-download size gate BEFORE raw.length
// is ever checked. Treat any non-identity encoding as unbounded → caller skips.
// identity / empty / missing = safe (stored size == decoded in-memory size).
function isUnsafeContentEncoding(contentEncoding) {
  if (contentEncoding == null) return false;
  const enc = String(contentEncoding).trim().toLowerCase();
  return enc !== '' && enc !== 'identity';
}

module.exports = {
  EXPORT_ROLES: EXPORT_ROLES,
  EXPORT_CAPS: EXPORT_CAPS,
  resolveExportAccess: resolveExportAccess,
  selectPhotosWithinCount: selectPhotosWithinCount,
  shouldSkipBySize: shouldSkipBySize,
  isUnsafeContentEncoding: isUnsafeContentEncoding,
};
