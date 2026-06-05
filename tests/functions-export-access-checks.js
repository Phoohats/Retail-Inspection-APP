// Phase 2B-2 (Codex NO-GO fix) — PURE export access policy + caps tests.
// Run: node tests/functions-export-access-checks.js
'use strict';
const {
  resolveExportAccess, selectPhotosWithinCount, shouldSkipBySize, isUnsafeContentEncoding,
  EXPORT_ROLES, EXPORT_CAPS,
} = require('../functions/inspectionExportAccess.js');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

// Alias-aware canonicalizer stub (mirrors canonicalOrgId for the legacy tenant).
const canon = (x) => (x === 'org_anvinest_001' ? 'org_anvinest' : x);
const A = (o) => resolveExportAccess(o);

// ── Role policy (same org) ──
['admin', 'manager', 'inspector'].forEach((role) => {
  const r = A({ tokenOrg: 'orgA', tokenRole: role, inspectionOrg: 'orgA' });
  ok('allow-same-org-' + role, r.allowed === true && r.canonicalOrg === 'orgA');
});
['viewer', 'contractor', '', 'guest'].forEach((role) => {
  const r = A({ tokenOrg: 'orgA', tokenRole: role, inspectionOrg: 'orgA' });
  ok('deny-same-org-' + (role || 'empty'), r.allowed === false && r.code === 'permission-denied');
});

// ── Tenant isolation ──
ok('deny-cross-org', A({ tokenOrg: 'orgA', tokenRole: 'inspector', inspectionOrg: 'orgB' }).allowed === false);
ok('deny-empty-token-org', A({ tokenOrg: '', tokenRole: 'admin', inspectionOrg: 'orgA' }).allowed === false);
ok('deny-empty-inspection-org', A({ tokenOrg: 'orgA', tokenRole: 'admin', inspectionOrg: '' }).allowed === false);

// ── Developer bypass (cross-org allowed, any/no role) ──
ok('allow-developer-cross-org',
   A({ tokenOrg: 'org_builtflow', tokenRole: 'developer', isDeveloper: true, inspectionOrg: 'orgB' }).allowed === true);
ok('allow-developer-no-role',
   A({ tokenOrg: '', tokenRole: '', isDeveloper: true, inspectionOrg: 'orgB' }).allowed === true);

// ── Issue 1 regression: legacy alias is the SAME tenant once canonicalized ──
const alias = A({ tokenOrg: 'org_anvinest', tokenRole: 'inspector',
  inspectionOrg: 'org_anvinest_001', canonicalize: canon });
ok('alias-same-tenant-allowed', alias.allowed === true,
   'token org_anvinest vs doc org_anvinest_001 must be allowed');
ok('alias-canonical-path', alias.canonicalOrg === 'org_anvinest',
   'export path keys on canonical org = ' + alias.canonicalOrg);
// Without canonicalization the raw compare would (wrongly) deny — proves the bug existed.
ok('alias-raw-would-deny',
   A({ tokenOrg: 'org_anvinest', tokenRole: 'inspector', inspectionOrg: 'org_anvinest_001' }).allowed === false,
   'raw (no canonicalize) denies — this was the bug');

// ── Caps ──
ok('caps-sane', EXPORT_CAPS.maxPhotos > 0 && EXPORT_CAPS.maxPhotoBytes > 0 && EXPORT_CAPS.maxTotalRawBytes > 0);
ok('roles-list', EXPORT_ROLES.join(',') === 'admin,manager,inspector');
const many = Array.from({ length: EXPORT_CAPS.maxPhotos + 5 }, (_, i) => 'p' + i);
const sel = selectPhotosWithinCount(many, EXPORT_CAPS.maxPhotos);
ok('count-cap-keeps-max', sel.kept.length === EXPORT_CAPS.maxPhotos);
ok('count-cap-skips-rest', sel.skipped === 5, 'skipped=' + sel.skipped);
ok('count-cap-empty-safe', selectPhotosWithinCount(null, 10).kept.length === 0);

// ── Pre-download size gate (shouldSkipBySize) — skip oversized BEFORE download ──
// getMetadata().size arrives as a STRING of bytes; the helper must parse it.
ok('size-skip-over-per-photo',
   shouldSkipBySize(String(EXPORT_CAPS.maxPhotoBytes + 1), 0, EXPORT_CAPS) === true,
   'a single original larger than maxPhotoBytes is skipped without downloading');
ok('size-keep-at-per-photo-limit',
   shouldSkipBySize(EXPORT_CAPS.maxPhotoBytes, 0, EXPORT_CAPS) === false,
   'exactly at the per-photo cap is allowed (boundary)');
ok('size-keep-normal',
   shouldSkipBySize(500 * 1024, 0, EXPORT_CAPS) === false,
   'a normal-sized photo passes the gate');
ok('size-skip-would-exceed-total',
   shouldSkipBySize(2 * 1024 * 1024, EXPORT_CAPS.maxTotalRawBytes - 1024, EXPORT_CAPS) === true,
   'a photo that would push the running total past maxTotalRawBytes is skipped');
ok('size-keep-fits-total',
   shouldSkipBySize(1024, EXPORT_CAPS.maxTotalRawBytes - (4 * 1024), EXPORT_CAPS) === false,
   'a photo that still fits under the total cap passes');
// Missing/unreliable metadata must NOT skip — caller falls back to post-download caps.
ok('size-missing-metadata-falls-through',
   shouldSkipBySize(NaN, 0, EXPORT_CAPS) === false
   && shouldSkipBySize(undefined, 0, EXPORT_CAPS) === false
   && shouldSkipBySize('', 0, EXPORT_CAPS) === false
   && shouldSkipBySize(null, 0, EXPORT_CAPS) === false,
   'NaN/undefined/empty/null size returns false (defer to post-download caps)');
ok('size-negative-falls-through',
   shouldSkipBySize(-5, 0, EXPORT_CAPS) === false,
   'a negative/garbage size is treated as unknown, not a skip');
ok('size-default-caps',
   shouldSkipBySize(EXPORT_CAPS.maxPhotoBytes + 1) === true,
   'omitting caps falls back to EXPORT_CAPS');

// ── Compressed-object gate (isUnsafeContentEncoding) — gzip defeats the size cap ──
// download() auto-decompresses, so a gzip object's stored size can't bound memory.
ok('enc-gzip-unsafe', isUnsafeContentEncoding('gzip') === true, 'gzip → skip (auto-decompress defeats size cap)');
ok('enc-gzip-cased-unsafe', isUnsafeContentEncoding('GZIP') === true && isUnsafeContentEncoding(' gzip ') === true, 'case/whitespace-insensitive');
ok('enc-br-unsafe', isUnsafeContentEncoding('br') === true, 'any non-identity compressing encoding → skip');
ok('enc-identity-safe', isUnsafeContentEncoding('identity') === false, 'identity = stored size == decoded size');
ok('enc-empty-safe', isUnsafeContentEncoding('') === false && isUnsafeContentEncoding(null) === false && isUnsafeContentEncoding(undefined) === false, 'missing/empty encoding = safe (plain object)');

console.log('\n=== functions-export-access: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
