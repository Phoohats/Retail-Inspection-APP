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

console.log('\n=== defect-instances: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
