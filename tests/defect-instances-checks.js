// Defect-instances (Model B sub-defects) unit checks — pure logic, no deps.
// Run: node tests/defect-instances-checks.js
'use strict';
const di = require('../src/data/defect-instances.js');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

const INSP = 'INS-A', ITEM = 'item-7', R = 1;

// 1. deterministic id format + seq starts at 1
let arr = [];
let a1 = di.makeInstance(INSP, ITEM, R, arr, { note: 'คอนกรีตยุบตัว' });
ok('id-format', a1.id === 'defect_INS-A_item-7_1_r1', a1.id);
ok('seq-starts-1', a1.seq === 1);
ok('groupKey', a1.groupKey === 'INS-A::item-7::r1', a1.groupKey);

// 2. idempotent retry — same unchanged array → same id (no dup on save retry)
let a1b = di.makeInstance(INSP, ITEM, R, arr);
ok('retry-idempotent', a1b.id === a1.id, a1b.id);

// 3. after persist, next add increments
arr.push(a1);
let a2 = di.makeInstance(INSP, ITEM, R, arr);
arr.push(a2);
let a3 = di.makeInstance(INSP, ITEM, R, arr);
arr.push(a3);
ok('seq-increments', a2.seq === 2 && a3.seq === 3, 'seqs ' + a2.seq + ',' + a3.seq);
ok('ids-distinct', a2.id === 'defect_INS-A_item-7_2_r1' && a3.id === 'defect_INS-A_item-7_3_r1');

// 4. display numbers derived (parent row #7 → 7.1, 7.2, 7.3)
let dn = di.instanceDisplayNumbers(7, arr);
ok('display-derived', dn[a1.id] === '7.1' && dn[a2.id] === '7.2' && dn[a3.id] === '7.3',
   JSON.stringify(dn));

// 5. soft-remove middle (7.2) → visible renumbers, record kept (audit)
let removed = di.softRemoveInstance(a2, 1000);
arr = arr.map(x => x.id === a2.id ? removed : x);
ok('soft-remove-sets-deletedAt', di.isInstanceDeleted(arr.find(x => x.id === a2.id)));
ok('removed-record-still-present', arr.some(x => x.id === a2.id), 'kept for audit (no hard-delete)');
let vis = di.visibleInstances(arr);
ok('visible-excludes-deleted', vis.length === 2 && vis.every(x => x.id !== a2.id));
let dn2 = di.instanceDisplayNumbers(7, arr);
ok('renumber-after-remove', dn2[a1.id] === '7.1' && dn2[a3.id] === '7.2',
   'a3 moved 7.3→7.2: ' + JSON.stringify(dn2));
ok('deleted-has-no-number', dn2[a2.id] === undefined);

// 6. undo restores within window
let restored = di.undoRemoveInstance(arr.find(x => x.id === a2.id));
arr = arr.map(x => x.id === a2.id ? restored : x);
ok('undo-restores', !di.isInstanceDeleted(arr.find(x => x.id === a2.id)));
ok('undo-back-to-3-visible', di.visibleInstances(arr).length === 3);

// 7. re-add after a (committed) delete → fresh seq, NO id collision with hidden one
arr = arr.map(x => x.id === a3.id ? di.softRemoveInstance(x, 2000) : x); // delete 7.3
let a4 = di.makeInstance(INSP, ITEM, R, arr);
ok('readd-fresh-seq', a4.seq === 4, 'seq=' + a4.seq + ' (counts deleted so no reuse)');
ok('readd-no-id-collision', a4.id !== a3.id && !arr.some(x => x.id === a4.id), a4.id);

// 8. id fragments sanitised (no spaces / unsafe chars)
let safe = di.instanceId('INS A/1', 'item 7#', 1, 1);
ok('id-sanitised', /^defect_[A-Za-z0-9_-]+_[A-Za-z0-9_-]+_1_r1$/.test(safe), safe);

// ── 8b. Phase 3a planPointKey — doc-id-safe, deterministic, COLLISION-FREE ──
let pkInst = di.planPointKey('item-7', 'defect_INS-A_item-7_2_r1');
ok('planPointKey-no-slash', pkInst.indexOf('/') === -1, 'doc id must not contain "/"');
ok('planPointKey-shape', /^item_[0-9a-f]+__inst_(self|[0-9a-f]+)$/.test(pkInst), pkInst);
ok('planPointKey-item-level', /__inst_self$/.test(di.planPointKey('item-7')),
   di.planPointKey('item-7'));
ok('planPointKey-item-level-empty', di.planPointKey('item-7', '') === di.planPointKey('item-7'));
ok('planPointKey-stable', di.planPointKey('item-7', 'x') === di.planPointKey('item-7', 'x'),
   'same inputs → same key (deterministic)');
ok('planPointKey-distinct', di.planPointKey('item-7', 'a') !== di.planPointKey('item-7', 'b'));
// Codex regressions — these collided under the old lossy _diClean encoding:
ok('planPointKey-collision-1',
   di.planPointKey('a__inst_b', '') !== di.planPointKey('a', 'b__inst_self'),
   'separator-in-fragment must NOT collide');
ok('planPointKey-collision-2',
   di.planPointKey('a/b', 'x') !== di.planPointKey('ab', 'x'),
   'lossy-strip collision (a/b vs ab) must be gone');
ok('planPointKey-collision-3',
   di.planPointKey('a/b', 'x') !== di.planPointKey('a b', 'x'),
   'two distinct strings cleaning to the same value must NOT collide');

// ── 9. Save-path regression: _normalizeItem / _normalizeInspection in
//      src/data/firestore.js must PRESERVE item.instances (notes/results/
//      seq/deletedAt). Regression for "defect sub-instance notes disappear":
//      normalize used to drop instances entirely on saveDraft/saveInspection.
(function normalizeSavePathChecks() {
  const fs   = require('fs');
  const path = require('path');
  const vm   = require('vm');
  const root = path.resolve(__dirname, '..');

  const store = new Map();
  const ctx = {
    console,
    window: {},
    localStorage: {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); },
      clear() { store.clear(); }
    },
    USE_FIREBASE: false, db: null, auth: null, firebase: null,
    setTimeout, clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/data/firestore.js'), 'utf8'),
    ctx, { filename: 'src/data/firestore.js' });

  ok('normalizeInstance-exported', typeof ctx._normalizeInstance === 'function');
  ok('normalizeItem-exported', typeof ctx._normalizeItem === 'function');

  // Mirror the real UI flow: add point #2, type a note, add point #3.
  const INS = 'INS-SAVE', IT = 'item-3', RD = 2;
  let insts = [];
  const p2 = di.makeInstance(INS, IT, RD, insts, { note: '', result: 'fail' });
  insts.push(p2);
  // user types a note on point #2
  insts.find(x => x.id === p2.id).note = 'รอยร้าวที่วงกบประตู';
  const p3 = di.makeInstance(INS, IT, RD, insts, { note: 'กระเบื้องแตก', result: 'fail' });
  insts.push(p3);

  // Save-path normalize of the whole item.
  const item = { id: IT, name: 'ประตู', result: 'fail', instances: insts };
  const nItem = ctx._normalizeItem(item);

  ok('save-keeps-instances-array', Array.isArray(nItem.instances) && nItem.instances.length === 2,
     'len=' + (nItem.instances && nItem.instances.length));
  const n2 = nItem.instances.find(x => x.id === p2.id);
  const n3 = nItem.instances.find(x => x.id === p3.id);
  ok('save-preserves-p2-note', !!n2 && n2.note === 'รอยร้าวที่วงกบประตู', n2 && n2.note);
  ok('save-preserves-p3-note', !!n3 && n3.note === 'กระเบื้องแตก', n3 && n3.note);
  ok('save-preserves-seq', !!n2 && n2.seq === 1 && !!n3 && n3.seq === 2);
  ok('save-preserves-grouping', !!n2 && n2.groupKey === p2.groupKey && n2.inspId === INS &&
     n2.itemId === IT && n2.round === RD);
  ok('save-preserves-result', !!n2 && n2.result === 'fail' && !!n3 && n3.result === 'fail');

  // Soft-delete ONLY point #3 → record kept (deletedAt set), point #2 note intact.
  let insts2 = insts.map(x => x.id === p3.id ? di.softRemoveInstance(x, '2026-05-31T00:00:00Z') : x);
  const nItem2 = ctx._normalizeItem({ id: IT, name: 'ประตู', result: 'fail', instances: insts2 });
  const d2 = nItem2.instances.find(x => x.id === p2.id);
  const d3 = nItem2.instances.find(x => x.id === p3.id);
  ok('softdelete-keeps-both-records', nItem2.instances.length === 2, 'no hard-delete on save');
  ok('softdelete-only-p3-tombstoned', !!d3 && d3.deletedAt === '2026-05-31T00:00:00Z' &&
     !!d2 && d2.deletedAt === null, 'p2.deletedAt=' + (d2 && d2.deletedAt));
  ok('softdelete-keeps-p2-note', !!d2 && d2.note === 'รอยร้าวที่วงกบประตู', d2 && d2.note);

  // Full inspection save path (saveDraft/saveInspection → _normalizeInspection).
  const nInsp = ctx._normalizeInspection({ id: INS, unitId: 'U-1', round: RD, items: [item] });
  const ii = nInsp.items[0].instances;
  ok('inspection-save-preserves-instances', Array.isArray(ii) && ii.length === 2 &&
     ii.some(x => x.note === 'รอยร้าวที่วงกบประตู'), 'len=' + (ii && ii.length));

  // No binary data smuggled into a normalized instance.
  ok('no-binary-in-instance', Object.values(nItem.instances[0]).every(
     v => typeof v !== 'string' || !/^data:|^blob:/.test(v)));

  // Empty item → instances is an empty array, never undefined (stable shape).
  ok('empty-item-instances-array', Array.isArray(ctx._normalizeItem({ id: 'x' }).instances));

  // ── Phase 1 (2026-06-03) — per-point photos: data model ──
  ok('makeInstance-default-photos-array', Array.isArray(di.makeInstance('I', 'it', 1, [], {}).photos),
     'every instance must start with photos: []');
  const photoItem = ctx._normalizeItem({
    id: 'itP', result: 'fail', instances: [{
      id: 'defect_I_itP_1_r1', seq: 1, note: 'crack', photos: [
        { photoId: 'pc', downloadUrl: 'https://x.firebasestorage.app/y.jpg', storagePath: 'p/y.jpg' },
        { photoId: 'pl', dataUrl: 'data:image/png;base64,AAAA', pendingUpload: true }
      ]
    }]
  });
  const pphotos = photoItem.instances[0].photos;
  ok('instance-photos-persisted', Array.isArray(pphotos) && pphotos.length === 2, 'len=' + (pphotos && pphotos.length));
  ok('instance-photo-keeps-cloud-url', !!pphotos && pphotos[0].downloadUrl === 'https://x.firebasestorage.app/y.jpg' && !!pphotos[0].photoId);
  ok('instance-photo-strips-base64', !!pphotos && pphotos[1].dataUrl === '' && pphotos[1].pendingUpload === true && !!pphotos[1].photoId,
     'no base64 in Firestore; pendingUpload + photoId kept for hydrate');
  ok('no-binary-in-instance-photo', !!pphotos && pphotos.every(p =>
     Object.values(p).every(v => typeof v !== 'string' || !/^data:|^blob:/.test(v))));
})();

// ── Note-loss regression (2A/2B), 2026-06-02 — static source contracts ──
(function () {
  const fs = require('fs');
  const path = require('path');
  const inspectSrc = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
  const inspModuleSrc = fs.readFileSync(path.join(__dirname, '..', 'src/data/firestore-inspections.js'), 'utf8');

  // 2B — cloud-merge must carry instances + count them as a local opinion,
  // else a background autosync drops sub-point notes.
  ok('2B-merge-counts-instances-as-opinion',
     /localHasOpinion[\s\S]{0,700}lit\.instances\)\s*&&\s*lit\.instances\.length\s*>\s*0/.test(inspModuleSrc),
     'localHasOpinion must include lit.instances.length > 0');
  ok('2B-merge-carries-instances',
     /Object\.assign\(\{\}, cit,[\s\S]{0,800}instances:\s*Array\.isArray\(lit\.instances\)\s*\?\s*lit\.instances\s*:\s*cit\.instances/.test(inspModuleSrc),
     'merge overlay must carry instances from the local item');

  // 2A — destructive re-render must harvest open textareas into the model first.
  ok('2A-harvest-helper-exists',
     /function _syncOpenNotesFromDOM\s*\(/.test(inspectSrc), 'helper missing');
  ok('2A-harvest-reads-defect-textareas',
     /function _syncOpenNotesFromDOM[\s\S]{0,600}data-dp-item[\s\S]{0,300}inst\.note = ta\.value/.test(inspectSrc),
     'harvest must write inst.note from data-dp textareas');
  ok('2A-addDefectPoint-harvests-before-render',
     /function addDefectPoint[\s\S]{0,260}_syncOpenNotesFromDOM\(\)[\s\S]{0,600}renderChecklist\(/.test(inspectSrc),
     'addDefectPoint must harvest BEFORE renderChecklist');
  ok('2A-removeDefectPoint-harvests-before-render',
     /function removeDefectPoint[\s\S]{0,260}_syncOpenNotesFromDOM\(\)[\s\S]{0,700}renderChecklist\(/.test(inspectSrc),
     'removeDefectPoint must harvest BEFORE renderChecklist');
  ok('2A-defect-textarea-has-data-hooks',
     /data-dp-item="'\s*\+\s*item\.id\s*\+\s*'"\s*data-dp-inst="'\s*\+\s*inst\.id/.test(inspectSrc),
     'defect textarea must carry data-dp-item + data-dp-inst');
  ok('2A-main-note-textarea-has-data-hook',
     /data-note-item="\$\{(item\.)?id\}"/.test(inspectSrc),
     'main note textarea must carry data-note-item');

  // ── Phase 1 (2026-06-03) — per-point photos: UI + offline contracts ──
  const fsSrc = fs.readFileSync(path.join(__dirname, '..', 'src/data/firestore.js'), 'utf8');
  ok('P1-instance-photo-render-fn', /function renderInstancePhotoGrid\s*\(/.test(inspectSrc));
  ok('P1-instance-photo-handler', /async function handleInstancePhoto\s*\(itemId, instId, input\)/.test(inspectSrc));
  ok('P1-instance-photo-remove', /async function removeInstancePhoto\s*\(itemId, instId, photoIndex\)/.test(inspectSrc));
  ok('P1-defectpoints-embeds-photo-grid',
     /function renderDefectPoints[\s\S]{0,2000}iphotos-'\s*\+\s*item\.id[\s\S]{0,160}renderInstancePhotoGrid\(item, inst\)/.test(inspectSrc),
     'each sub-point card must render its own photo grid');
  ok('P1-instance-photo-input-wired',
     /onchange="handleInstancePhoto\(\\'/.test(inspectSrc) || /handleInstancePhoto\(\\'' \+ item\.id/.test(inspectSrc) || inspectSrc.includes("handleInstancePhoto(\\'"),
     'hidden file input must call handleInstancePhoto');
  ok('P1-hydrate-walks-instance-photos',
     /for \(const inst of item\.instances \|\| \[\]\)[\s\S]{0,120}inst\.photos/.test(inspectSrc),
     'hydratePendingPhotoPreviews must restore instances[].photos too');
  ok('P1-queuePhotoRetry-has-instId',
     /function queuePhotoRetry\(photo, itemId, file, photoType, instId\)/.test(inspectSrc));
  ok('P1-normalizeInstance-persists-photos',
     /photos: \(inst\.photos \|\| \[\]\)\.map\(_normalizePhoto\)/.test(fsSrc),
     '_normalizeInstance must persist instance photos via _normalizePhoto');
  ok('P1-retry-replay-patches-instances',
     /instances: item\.instances\.map\(inst\s*=>[\s\S]{0,200}_applyUpload/.test(fsSrc),
     'photo_retry replay must also patch instances[].photos');

  // ── Phase 1 review fixes (2026-06-03, Codex re-review) ──
  const storageSrc = fs.readFileSync(path.join(__dirname, '..', 'src/data/storage.js'), 'utf8');
  ok('P1fix-photo-cap-defined', /const MAX_PHOTOS_POINT = \d+/.test(storageSrc),
     'per-point photo cap MAX_PHOTOS_POINT must exist (no more unlimited)');
  ok('P1fix-handler-enforces-cap',
     /MAX_PHOTOS_POINT[\s\S]{0,60}- inst\.photos\.length[\s\S]{0,120}roomLeft <= 0/.test(inspectSrc),
     'handleInstancePhoto must block when the point is at MAX_PHOTOS_POINT');
  ok('P1fix-addbtn-respects-cap',
     /photos\.length < cap[\s\S]{0,160}photo-add/.test(inspectSrc),
     'renderInstancePhotoGrid add button must hide at the cap');
  ok('P1fix-undo-blob-guard',
     /var undone = false;[\s\S]{0,400}undone = true;[\s\S]{0,400}if \(undone\) return;/.test(inspectSrc),
     'removeInstancePhoto must NOT delete the blob if the user undoes (pending photo)');
  ok('P1fix-docsize-guard',
     /async function handleInstancePhoto[\s\S]{0,4200}_estimateInspectionBytes\(\) >= DOC_SIZE_WARN_BYTES/.test(inspectSrc),
     'handleInstancePhoto must warn when the doc approaches the size budget');
  ok('P1fix-replay-targets-instId',
     /op\.instId && Array\.isArray\(item\.instances\)[\s\S]{0,160}inst\.id === op\.instId/.test(fsSrc),
     'photo_retry replay must target the named instance via op.instId');
})();

console.log('\n=== defect-instances: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
