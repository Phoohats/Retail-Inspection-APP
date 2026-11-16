// functions-storage-path-guard-checks.js — VERIFY-001 (2026-11-16, revised).
// The Excel export reads photo/plan files with the admin SDK (storage.rules do
// not apply) using paths stored in documents inspectors can write. Proves:
// (1) only paths of the export's org pass (same rule as storage.rules), legacy
// org-less photo paths only when their inspection doc is of the same org,
// (2) both fetch loops skip a foreign path WITHOUT touching Storage,
// (3) production wires the guard in and checks legacy inspection docs.
'use strict';
const fs = require('fs');
const path = require('path');
const { isAllowedPhotoPath, isAllowedPlanPath, legacyInspectionIdsOf } = require('../functions/storagePathGuard');
const { fetchPhotoBuffers } = require('../functions/inspectionPhotoFetch');
const { fetchPlanPinImages } = require('../functions/inspectionPlanFetch');

let pass = 0; const fails = [];
function ok(name, cond, info) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name + (info ? ' :: ' + info : '')); } }

const canonicalize = o => ({ org_anvinest_001: 'org_anvinest' })[String(o).toLowerCase()] || String(o);
// legacy inspection "insOwn" was looked up and belongs to this org; "insB" belongs to org B
const ctx = { orgId: 'org_anvinest', canonicalize, legacyInspectionIds: new Set(['insOwn']) };

// 1. pure rules
ok('own org photo passes', isAllowedPhotoPath('inspections/org_anvinest/p1/unitA/insp1/item1/ph1.jpg', ctx));
ok('legacy alias org passes', isAllowedPhotoPath('inspections/org_anvinest_001/p1/unitA/insp1/item1/ph1.jpg', ctx));
ok('any room of the own org passes (storage.rules allow the same; no room check that the client could fake)',
  isAllowedPhotoPath('inspections/org_anvinest/p1/unitByNumber-12A/insp1/item1/ph1.jpg', ctx));
ok('another org is refused', !isAllowedPhotoPath('inspections/org_other/p1/unitA/insp1/item1/ph1.jpg', ctx));
ok('legacy path passes only when its inspection doc is of this org', isAllowedPhotoPath('inspections/p1/unitA/insOwn/item1/ph1.jpg', ctx));
ok('ATTACK: legacy path of another org\'s inspection is refused even if the room id was rewritten to match',
  !isAllowedPhotoPath('inspections/projB/unitB/insB/item/f.jpg', Object.assign({}, ctx, { unitIds: ['unitB'] })));
ok('legacy path with no looked-up ids is refused', !isAllowedPhotoPath('inspections/p1/unitA/insOwn/item1/ph1.jpg', { orgId: 'org_anvinest', canonicalize }));
ok('legacy ids are collected for lookup',
  JSON.stringify([...legacyInspectionIdsOf(['inspections/p/u/insX/i/f.jpg', 'inspections/org/p/u/insY/i/f.jpg', 'x', null])]) === '["insX"]');
['signatures/p1/unitA/insp1/sig.png', 'exports/org_other/insp/x.xlsx', 'plans/org_anvinest/p1/unitA/plan.jpg',
 'inspections/org_anvinest/p1/unitA/../../org_other/x/y.jpg', '/inspections/org_anvinest/p1/unitA/i/it/f.jpg',
 'inspections//org_anvinest/p1/unitA/i/it/f.jpg', 'inspections/org_anvinest /p1/unitA/i/it/f.jpg', 'inspections\\org_other\\x', '', null, 42]
  .forEach(p => ok('refused: ' + JSON.stringify(p), !isAllowedPhotoPath(p, ctx)));
ok('own plan passes (any room id form, e.g. doc id of a room opened by unit number)', isAllowedPlanPath('plans/org_anvinest/p1/docId123/f1.jpg', ctx));
ok('plan of another org is refused', !isAllowedPlanPath('plans/org_other/p1/unitA/f1.jpg', ctx));
ok('photo path is not a plan path', !isAllowedPlanPath('inspections/org_anvinest/p1/unitA/i/it/f.jpg', ctx));

// 2. the loops skip foreign paths before any Storage call
(async () => {
  const touched = [];
  const bucket = { file: p => ({ getMetadata: async () => { touched.push(p); return [{ size: 10 }]; }, download: async () => { touched.push('dl:' + p); return [Buffer.alloc(10)]; } }) };
  const sharp = () => ({ rotate() { return this; }, resize() { return this; }, jpeg() { return this; }, toBuffer: async () => Buffer.from('j') });
  const own = 'inspections/org_anvinest/p1/unitA/insp1/it/ok.jpg';
  const foreign = 'inspections/org_other/p9/unitZ/insp9/it/secret.jpg';
  const r = await fetchPhotoBuffers({ points: [{ photos: [{ photoId: 'a', storagePath: own }, { photoId: 'b', storagePath: foreign }] }],
    bucket, sharp, isAllowedPath: p => isAllowedPhotoPath(p, ctx) });
  ok('photo loop embeds the own photo', !!r.images.a);
  ok('photo loop skips the foreign photo without touching Storage', !r.images.b && r.skippedPhotos === 1 && !touched.some(t => t.indexOf('secret') !== -1), JSON.stringify(touched));

  const touched2 = [];
  const bucket2 = { file: p => ({ getMetadata: async () => { touched2.push(p); return [{ size: 10 }]; }, download: async () => { touched2.push('dl:' + p); return [Buffer.alloc(10)]; } }) };
  await fetchPlanPinImages({ points: [{ itemId: 'i1', instId: '' }], floors: [{ floorId: 'f1', storagePath: 'plans/org_other/p9/unitZ/f1.jpg' }],
    pins: [{ itemId: 'i1', instId: '', floorId: 'f1', x: 0.5, y: 0.5 }], bucket: bucket2, sharp,
    isAllowedPath: p => isAllowedPlanPath(p, ctx) }).catch(() => ({}));
  ok('plan loop never reads another org\'s plan', touched2.length === 0, JSON.stringify(touched2));

  // 3. production wiring (a guard that is never passed protects nothing)
  const IDX = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');
  ok('export passes the photo guard', /fetchPhotoBuffers\(\{[\s\S]*?isAllowedPath: \(p\) => isAllowedPhotoPath\(p, pathCtx\)/.test(IDX));
  ok('export passes the plan guard', /fetchPlanPinImages\(\{[\s\S]*?isAllowedPath: \(p\) => isAllowedPlanPath\(p, pathCtx\)/.test(IDX));
  ok('guard context = canonical org of the export + legacy inspection ids checked against their docs',
    /const pathCtx = \{ orgId: orgId, canonicalize: canonicalOrgId, legacyInspectionIds: legacyInspectionIds \};/.test(IDX)
      && /canonicalOrgId\(\(d\.data\(\) \|\| \{\}\)\.organizationId\) === orgId\) legacyInspectionIds\.add\(id\)/.test(IDX)
      && IDX.indexOf('const orgId = access.canonicalOrg;') < IDX.indexOf('const pathCtx'));
  ok('the guard does not use client-written room ids', !/unitIds/.test(IDX.slice(IDX.indexOf('const pathCtx'), IDX.indexOf('const pathCtx') + 200)));

  console.log(`\n=== functions-storage-path-guard: ${pass} passed, ${fails.length} failed ===`);
  if (fails.length) process.exit(1);
})();
