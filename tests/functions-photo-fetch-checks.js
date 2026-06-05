// Phase 2B-2 harden — fetchPhotoBuffers mock tests (no Storage/sharp needed).
// Proves the allow-path wiring the emulator suite intentionally skips:
//  - an OVERSIZED photo is skipped from metadata and NEVER calls download()
//  - metadata-unavailable fails CLOSED (no download)
//  - maxAttemptedRefs bounds how many refs touch Storage
//  - the post-download cap still catches stale "small" metadata
// Run: node tests/functions-photo-fetch-checks.js
'use strict';
const { fetchPhotoBuffers } = require('../functions/inspectionPhotoFetch.js');
const { EXPORT_CAPS } = require('../functions/inspectionExportAccess.js');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

// Fake bucket: records every getMetadata()/download() call so we can assert
// download() is NOT reached for oversized/unavailable photos.
function fakeBucket(files) {
  const calls = { getMetadata: [], download: [] };
  return {
    calls: calls,
    file(path) {
      const f = files[path] || {};
      return {
        async getMetadata() {
          calls.getMetadata.push(path);
          if (f.metaThrows) throw new Error('metadata unavailable');
          return [{ size: f.size, contentEncoding: f.contentEncoding }];
        },
        async download() {
          calls.download.push(path);
          if (f.downloadThrows) throw new Error('download failed');
          const n = f.bytes != null ? f.bytes : (Number(f.size) || 0);
          return [Buffer.alloc(n)];
        },
      };
    },
  };
}
// Fake sharp: chainable, returns a tiny buffer — never touches real images.
const fakeSharp = () => {
  const chain = {
    rotate: () => chain, resize: () => chain, jpeg: () => chain,
    toBuffer: async () => Buffer.from('jpeg'),
  };
  return chain;
};
const pts = (refs) => [{ photos: refs }];

(async function main() {
  // ── 1. THE Codex test: oversized original is skipped from metadata, download() never called ──
  {
    const b = fakeBucket({ 'p/big.jpg': { size: EXPORT_CAPS.maxPhotoBytes + 1 } });
    const r = await fetchPhotoBuffers({ points: pts([{ photoId: 'big', storagePath: 'p/big.jpg' }]), bucket: b, sharp: fakeSharp });
    ok('oversized-skipped', r.skippedPhotos === 1 && Object.keys(r.images).length === 0 && r.capHit === true);
    ok('oversized-no-download', b.calls.download.length === 0,
       'download() must NOT be called for an oversized original (still in storage, not memory)');
    ok('oversized-did-read-metadata', b.calls.getMetadata.length === 1);
  }

  // ── 2. Normal photo: downloads, downscales, embeds ──
  {
    const b = fakeBucket({ 'p/ok.jpg': { size: 500 * 1024 } });
    const r = await fetchPhotoBuffers({ points: pts([{ photoId: 'ok', storagePath: 'p/ok.jpg' }]), bucket: b, sharp: fakeSharp });
    ok('normal-embedded', Object.keys(r.images).length === 1 && r.images.ok.extension === 'jpeg' && r.skippedPhotos === 0);
    ok('normal-downloaded-once', b.calls.download.length === 1);
  }

  // ── 3. Metadata unavailable → FAIL CLOSED (skip, no download) ──
  {
    const b = fakeBucket({ 'p/x.jpg': { metaThrows: true } });
    const r = await fetchPhotoBuffers({ points: pts([{ photoId: 'x', storagePath: 'p/x.jpg' }]), bucket: b, sharp: fakeSharp });
    ok('meta-unavailable-skipped', r.skippedPhotos === 1 && Object.keys(r.images).length === 0 && r.capHit === true);
    ok('meta-unavailable-no-download', b.calls.download.length === 0,
       'unknown-size object must never be pulled into memory');
  }

  // ── 4. Garbage metadata size (non-numeric / negative) → fail closed ──
  {
    const b = fakeBucket({ 'p/g.jpg': { size: 'not-a-number' }, 'p/n.jpg': { size: -10 } });
    const r = await fetchPhotoBuffers({ points: pts([
      { photoId: 'g', storagePath: 'p/g.jpg' }, { photoId: 'n', storagePath: 'p/n.jpg' },
    ]), bucket: b, sharp: fakeSharp });
    ok('garbage-meta-skipped', r.skippedPhotos === 2 && Object.keys(r.images).length === 0);
    ok('garbage-meta-no-download', b.calls.download.length === 0);
  }

  // ── 5. Total-byte cap enforced from metadata BEFORE download ──
  {
    const caps = { maxPhotos: 60, maxPhotoBytes: 8 * 1024 * 1024, maxTotalRawBytes: 1000, maxAttemptedRefs: 200 };
    const b = fakeBucket({ 'p/a.jpg': { size: 700 }, 'p/b.jpg': { size: 700 } });
    const r = await fetchPhotoBuffers({ points: pts([
      { photoId: 'a', storagePath: 'p/a.jpg' }, { photoId: 'b', storagePath: 'p/b.jpg' },
    ]), bucket: b, sharp: fakeSharp, caps });
    ok('total-cap-embeds-first', Object.keys(r.images).length === 1 && r.images.a);
    ok('total-cap-skips-second-no-download', b.calls.download.length === 1 && r.skippedPhotos === 1,
       'second photo would exceed total → skipped from metadata, not downloaded');
  }

  // ── 6. maxAttemptedRefs ceiling bounds Storage work ──
  {
    const caps = { maxPhotos: 60, maxPhotoBytes: 8 * 1024 * 1024, maxTotalRawBytes: 120 * 1024 * 1024, maxAttemptedRefs: 2 };
    const files = {}; const refs = [];
    for (let i = 0; i < 5; i++) { files['p/' + i] = { size: EXPORT_CAPS.maxPhotoBytes + 1 }; refs.push({ photoId: 'r' + i, storagePath: 'p/' + i }); }
    const b = fakeBucket(files);
    const r = await fetchPhotoBuffers({ points: pts(refs), bucket: b, sharp: fakeSharp, caps });
    ok('attempts-ceiling-bounds-storage', b.calls.getMetadata.length === 2 && r.attempted === 2,
       'only 2 of 5 refs touched Storage; rest cut by maxAttemptedRefs — getMetadata=' + b.calls.getMetadata.length);
    ok('attempts-ceiling-counts-rest-skipped', r.skippedPhotos === 5 && r.capHit === true);
  }

  // ── 7. Post-download safety net: metadata says small, bytes come back large ──
  {
    const b = fakeBucket({ 'p/lie.jpg': { size: 1000, bytes: EXPORT_CAPS.maxPhotoBytes + 1 } });
    const r = await fetchPhotoBuffers({ points: pts([{ photoId: 'lie', storagePath: 'p/lie.jpg' }]), bucket: b, sharp: fakeSharp });
    ok('stale-meta-downloaded-then-skipped', b.calls.download.length === 1 && Object.keys(r.images).length === 0 && r.skippedPhotos === 1,
       'pre-gate passed on a lying small size, post-download cap caught the real bytes');
  }

  // ── 7b. gzip object: small stored size but auto-decompress would bomb memory → skip, no download ──
  {
    const b = fakeBucket({ 'p/bomb.jpg': { size: 1024, contentEncoding: 'gzip' } });
    const r = await fetchPhotoBuffers({ points: pts([{ photoId: 'bomb', storagePath: 'p/bomb.jpg' }]), bucket: b, sharp: fakeSharp });
    ok('gzip-skipped', r.skippedPhotos === 1 && Object.keys(r.images).length === 0 && r.capHit === true);
    ok('gzip-no-download', b.calls.download.length === 0,
       'compressed object must NOT be downloaded — download() auto-decompresses and the stored size cannot bound memory');
  }
  // ── 7c. identity / absent encoding still downloads normally (no false-skip regression) ──
  {
    const b = fakeBucket({ 'p/id.jpg': { size: 400 * 1024, contentEncoding: 'identity' } });
    const r = await fetchPhotoBuffers({ points: pts([{ photoId: 'id', storagePath: 'p/id.jpg' }]), bucket: b, sharp: fakeSharp });
    ok('identity-encoding-embedded', Object.keys(r.images).length === 1 && b.calls.download.length === 1,
       'identity (or absent) encoding is a plain object — still embedded');
  }

  // ── 8. Dedupe + pending/no-path refs are ignored (not attempted) ──
  {
    const b = fakeBucket({ 'p/d.jpg': { size: 500 * 1024 } });
    const r = await fetchPhotoBuffers({ points: pts([
      { photoId: 'd', storagePath: 'p/d.jpg' },
      { photoId: 'd', storagePath: 'p/d.jpg' },            // dup
      { photoId: 'pend', storagePath: 'p/e.jpg', pendingUpload: true },
      { photoId: 'nopath' },                                // no storagePath
    ]), bucket: b, sharp: fakeSharp });
    ok('dedupe-and-pending-ignored', Object.keys(r.images).length === 1 && r.attempted === 1 && b.calls.getMetadata.length === 1);
  }

  console.log('\n=== functions-photo-fetch: ' + pass + ' passed, ' + fail + ' failed ===');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
