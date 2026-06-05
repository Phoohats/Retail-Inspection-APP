// Phase 2B-2 — unit test for the PURE export model (Firestore doc → points).
// Run: node tests/functions-export-model-checks.js
'use strict';
const { buildExportModel } = require('../functions/inspectionExportModel.js');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

const inspection = {
  organizationId: 'orgA', round: 2,
  items: [
    {
      id: 'beam01',
      category: 'structure', name: 'คาน', result: 'fail', severity: 'major', note: 'ร้าว',
      photos: [
        { photoId: 'p1', storagePath: 'inspections/a/b/c/i/p1.jpg' },          // real
        { photoId: 'p2', pendingUpload: true },                                 // pending
      ],
      instances: [
        { seq: 2, result: 'fail', severity: 'minor', note: 'จุดสอง', deletedAt: null,
          photos: [{ photoId: 'p3', storagePath: 'inspections/a/b/c/i/p3.jpg' }] },
        { seq: 3, result: 'fail', severity: 'minor', note: 'ลบแล้ว', deletedAt: 123 },  // soft-deleted
      ],
    },
    { category: 'finish', name: 'ผนัง', result: 'pass', severity: '', note: '', photos: [] },
  ],
};

const m = buildExportModel(inspection);

ok('point-count', m.points.length === 3, 'item1 + 1 visible instance + item2 = ' + m.points.length);
ok('row-numbers', m.points.map(p => p.no).join(',') === '1,2,3');
ok('point-numbers', m.points.map(p => p.pointNo).join(',') === '1,2,1',
   'item=1, instance=2, next item=1');
ok('soft-deleted-excluded', !m.points.some(p => p.note === 'ลบแล้ว'), 'deleted instance must not appear');
ok('carries-fields', m.points[0].name === 'คาน' && m.points[0].severity === 'major'
   && m.points[0].note === 'ร้าว' && m.points[0].category === 'structure');
ok('instance-row', m.points[1].pointNo === '2' && m.points[1].note === 'จุดสอง');
// R4 — itemId/instId let the orchestrator match a plan pin to its row. The
// item-level point uses instId='' (where pins are placed); instances carry theirs.
ok('item-level-ids', m.points[0].itemId === 'beam01' && m.points[0].instId === '',
   'item-level point: itemId set, instId empty (item-level pin target)');
ok('instance-ids', m.points[1].itemId === 'beam01',
   'instance points inherit their itemId (for completeness; pins are item-level)');

ok('photo-refs', m.points[0].photos.length === 2 && m.points[0].photos[0].photoId === 'p1');
ok('real-photo-not-pending', m.points[0].photos[0].pendingUpload === false
   && m.points[0].photos[0].storagePath.indexOf('p1.jpg') > -1);
ok('missing-path-is-pending', m.points[0].photos[1].pendingUpload === true,
   'no storagePath ⇒ pendingUpload true (server can only embed Storage photos)');
ok('pending-count', m.pendingCount === 1, 'one pending photo across the inspection = ' + m.pendingCount);
ok('empty-inspection-safe', buildExportModel({}).points.length === 0 && buildExportModel().pendingCount === 0);

console.log('\n=== functions-export-model: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
