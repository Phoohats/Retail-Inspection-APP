// tests/reliability-fixes-checks.js
//
// Static checks for the 2026-05-18 reliability follow-up patch:
//   • _editRevision is bumped on every local edit path
//   • saveDraft's bg cloud callback compares captured _editRevision
//   • inspection_draft queue entries carry draftRevision + clientUpdatedAt
//   • processPendingQueue() rejects stale inspection_draft entries
//   • successful cloud save prunes stale queued ops
//   • queued data does NOT serialise serverTimestamp() sentinels
//
// Run with: node tests/reliability-fixes-checks.js

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const failures = [];
const passes = [];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function ok(name, condition, detail) {
  if (condition) {
    console.log('[pass] ' + name);
    passes.push(name);
  } else {
    failures.push(name + ': ' + (detail || ''));
    console.error('[FAIL] ' + name + (detail ? ': ' + detail : ''));
  }
}

const inspect = read('inspect.html');
// 2026-05-19 Phase 2: firestore.js was split into 5 modules. Concatenate
// for static checks so existing regexes keep working.
const firestore = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => read('src/data/' + f))
  .join('\n\n/* === module boundary === */\n\n');

// ─── inspect.html ────────────────────────────────────────────────────────────

ok(
  '_editRevision declared at module scope',
  /let\s+_editRevision\s*=\s*0\s*;/.test(inspect),
  'expected "let _editRevision = 0;"'
);

ok(
  '_saveRevision is fully removed (replaced by _editRevision)',
  !/_saveRevision/.test(inspect),
  'leftover _saveRevision reference exists'
);

ok(
  'autoSaveDraft bumps _editRevision immediately (before debounce timeout)',
  /function\s+autoSaveDraft\s*\(\s*\)\s*\{[\s\S]{0,400}?_editRevision\+\+[\s\S]{0,200}?setTimeout/.test(inspect),
  'expected _editRevision++ inside autoSaveDraft BEFORE setTimeout'
);

ok(
  'saveDraft captures _editRevision without incrementing it',
  /const\s+_myEditRevision\s*=\s*_editRevision\s*;/.test(inspect),
  'expected "const _myEditRevision = _editRevision;" in saveDraft'
);

ok(
  'background cloud callback compares _myEditRevision === _editRevision',
  /_myEditRevision\s*===\s*_editRevision/.test(inspect),
  'guard not found'
);

ok(
  'handlePhoto bumps _editRevision before saveDraft',
  /if\s*\(\s*added\s*\)\s*\{[\s\S]{0,600}?_editRevision\+\+[\s\S]{0,200}?await\s+saveDraft\s*\(\s*\)/.test(inspect),
  'expected _editRevision++ in handlePhoto added-branch'
);

ok(
  'removeItemPhoto bumps _editRevision before saveDraft',
  /removeItemPhoto[\s\S]{0,1200}?_editRevision\+\+[\s\S]{0,1500}?await\s+saveDraft/.test(inspect),
  'expected _editRevision++ in removeItemPhoto'
);

ok(
  'addCustomItem bumps _editRevision before saveDraft',
  /async\s+function\s+addCustomItem[\s\S]{0,1500}?_editRevision\+\+[\s\S]{0,200}?await\s+saveDraft/.test(inspect),
  'expected _editRevision++ in addCustomItem'
);

ok(
  'removeCustomItem bumps _editRevision before saveDraft',
  /async\s+function\s+removeCustomItem[\s\S]{0,800}?_editRevision\+\+[\s\S]{0,200}?await\s+saveDraft/.test(inspect),
  'expected _editRevision++ in removeCustomItem'
);

// ─── src/data/firestore.js ───────────────────────────────────────────────────

ok(
  'draftRevision is preserved by _normalizeInspection',
  /draftRevision:\s*Number\(insp\.draftRevision\s*\|\|\s*0\)/.test(firestore),
  'expected draftRevision in _normalizeInspection return'
);

ok(
  'saveInspection bumps draftRevision on draft writes',
  /workflowStatus\s*===\s*'draft'[\s\S]{0,300}?normalized\.draftRevision\s*=\s*Number\([^)]+\)\s*\+\s*1/.test(firestore),
  'expected +1 bump when workflowStatus === draft'
);

ok(
  'enqueuePendingWrite payload carries draftRevision',
  /enqueuePendingWrite\(\{[\s\S]{0,200}?type:\s*['"]inspection_draft['"][\s\S]{0,200}?draftRevision:\s*normalized\.draftRevision/.test(firestore),
  'queue entry missing draftRevision'
);

ok(
  'enqueuePendingWrite payload carries clientUpdatedAt',
  /enqueuePendingWrite\(\{[\s\S]{0,400}?clientUpdatedAt:\s*_clientUpdatedAt/.test(firestore),
  'queue entry missing clientUpdatedAt'
);

ok(
  'queued data does NOT pass raw _serverOrIso() into JSON-stringified payload',
  // queueData should explicitly set updatedAt to _clientUpdatedAt (ISO string),
  // NOT to _serverOrIso() (which is a FieldValue sentinel under USE_FIREBASE).
  /queueData\s*=\s*\{[\s\S]{0,400}?updatedAt:\s*_clientUpdatedAt/.test(firestore)
  && !/queueData[\s\S]{0,200}?updatedAt:\s*_serverOrIso/.test(firestore),
  'queueData.updatedAt must be the ISO string, not _serverOrIso()'
);

ok(
  '_pruneStaleDraftQueue helper exists',
  /function\s+_pruneStaleDraftQueue\s*\(\s*inspectionId\s*,\s*savedRevision\s*\)/.test(firestore),
  'helper missing'
);

ok(
  'successful cloud save calls _pruneStaleDraftQueue',
  /window\.__lastFirestoreError\s*=\s*null;[\s\S]{0,400}?_pruneStaleDraftQueue\(id,\s*normalized\.draftRevision\)/.test(firestore),
  'prune call missing on cloud success'
);

ok(
  'processPendingQueue inspection_draft handler reads draftRevision from queue op',
  /queuedRev\s*=\s*Number\(op\.draftRevision\s*\|\|\s*0\)/.test(firestore),
  'queued revision read missing'
);

ok(
  'processPendingQueue inspection_draft handler drops stale (queued <= current)',
  /queuedRev\s*>\s*curRev[\s\S]{0,200}?shouldApply\s*=\s*true/.test(firestore),
  'stale-rev gate missing'
);

ok(
  'processPendingQueue inspection_draft handler drops when cloud is not draft',
  /curStatus\s*!==\s*['"]draft['"][\s\S]{0,80}?shouldApply\s*=\s*false/.test(firestore),
  'workflow-status guard missing'
);

ok(
  'processPendingQueue inspection_draft replay rewrites updatedAt with _serverOrIso()',
  /writeNow\s*=\s*Object\.assign\([^)]+\)[\s\S]*?updatedAt:\s*_serverOrIso\(\)/.test(firestore)
  || /writeNow[\s\S]{0,400}?updatedAt:\s*_serverOrIso\(\)/.test(firestore),
  'replay must rewrite updatedAt with fresh _serverOrIso()'
);

// ─── summary ─────────────────────────────────────────────────────────────────

console.log('\n' + passes.length + ' passed, ' + failures.length + ' failed');
if (failures.length) {
  failures.forEach(function(f) { console.error('  - ' + f); });
  process.exit(1);
}
process.exit(0);
