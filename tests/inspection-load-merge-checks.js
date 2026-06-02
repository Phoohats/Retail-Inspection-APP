// Regression: reopening a draft must NOT discard unsynced local edits (e.g. a
// just-attached pending photo) by blindly trusting the cloud copy.
// Covers _preferFresherInspection + the getInspectionById / getInspection wiring.
// Run: node tests/inspection-load-merge-checks.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { _preferFresherInspection } = require('../src/data/firestore-inspections.js');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

const photo = (id, pending) => ({ photoId: id, pendingUpload: !!pending, downloadUrl: '' });
const insp = (rev, status, photos) => ({
  id: 'INS-1', workflowStatus: status || 'draft', draftRevision: rev,
  items: [{ id: 'it1', result: 'fail', photos: photos || [] }]
});

// 1. null guards
ok('cloud-null-returns-local', _preferFresherInspection(null, insp(2)) && _preferFresherInspection(null, insp(2)).draftRevision === 2);
ok('local-null-returns-cloud', _preferFresherInspection(insp(3), null).draftRevision === 3);
ok('both-null-returns-null', _preferFresherInspection(null, null) === null);

// 2. THE BUG: local has unsynced edits (higher rev) incl. a pending photo →
//    must return LOCAL so the photo survives reopen.
const cloudNoPhoto = insp(4, 'draft', []);
const localWithPendingPhoto = insp(5, 'draft', [photo('p_1', true)]);
const r = _preferFresherInspection(cloudNoPhoto, localWithPendingPhoto);
ok('local-newer-wins (pending photo survives)', r === localWithPendingPhoto &&
   r.items[0].photos.length === 1 && r.items[0].photos[0].photoId === 'p_1',
   'rev local=5 > cloud=4');

// 3. cloud ahead (another device) → cloud wins
ok('cloud-ahead-wins', _preferFresherInspection(insp(7), insp(5)).draftRevision === 7);

// 4. tie → cloud is canonical
const c = insp(6), l = insp(6);
ok('tie-prefers-cloud', _preferFresherInspection(c, l) === c);

// 5. cloud terminal must NOT be overridden by a higher-rev local draft
const cloudSigned = insp(3, 'signed');
const localDraftAhead = insp(9, 'draft');
ok('cloud-terminal-never-overridden', _preferFresherInspection(cloudSigned, localDraftAhead) === cloudSigned,
   'submitted/signed cloud wins over unsynced local draft');
const cloudSubmitted = insp(2, 'submitted');
ok('cloud-submitted-never-overridden', _preferFresherInspection(cloudSubmitted, insp(8, 'draft')) === cloudSubmitted);

// 6. Static-contract — the load paths actually use the helper.
const src = fs.readFileSync(path.join(__dirname, '..', 'src/data/firestore-inspections.js'), 'utf8');
ok('getInspectionById-uses-helper',
   /async function getInspectionById[\s\S]{0,1300}_preferFresherInspection\(cloud, local\)/.test(src),
   'getInspectionById must reconcile cloud vs local');
ok('getInspectionById-reads-local',
   /async function getInspectionById[\s\S]{0,400}LOCAL_KEYS\.INSPECTIONS/.test(src),
   'getInspectionById must read the local copy');
ok('getInspection-uses-helper',
   /async function getInspection\(unitId\)[\s\S]{0,500}_preferFresherInspection\(top, local\)/.test(src),
   'getInspection must reconcile latest cloud vs local');

// 7. createdBy heal — a draft stamped the legacy 'public-link-user' sentinel
// (pre auth-first fix) can never satisfy the create rule createdBy==uid, so
// saveInspection must re-stamp it with the real current uid. Confirmed root
// cause of "saveInspection: permission-denied" (CLOUD_DOC_EXISTS? false →
// CREATE, INSPECTION.createdBy='public-link-user' ≠ CLAIMS.uid).
ok('saveInspection heals legacy public-link-user createdBy',
   /normalized\.createdBy === _legacyUid[\s\S]{0,140}normalized\.createdBy = _currentUid\(\)/.test(src),
   'saveInspection must re-stamp createdBy when it is the public-link sentinel');
ok('legacy sentinel references PUBLIC_USER_ID',
   /_legacyUid\s*=\s*\(typeof PUBLIC_USER_ID[\s\S]{0,60}'public-link-user'/.test(src),
   'heal must resolve the public-link sentinel safely');

console.log('\n=== inspection-load-merge: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
