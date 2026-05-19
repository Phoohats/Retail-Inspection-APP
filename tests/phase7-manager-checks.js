// Phase 7 Manager Controls — structural checks
// Run: node tests/phase7-manager-checks.js

const fs   = require('fs');
const path = require('path');

let pass = 0, fail = 0;

function check(label, condition) {
  if (condition) { console.log('PASS:', label); pass++; }
  else           { console.error('FAIL:', label); fail++; }
}

// ── Load files ────────────────────────────────────────────────
const managerHtml  = fs.readFileSync(path.join(__dirname, '../manager.html'), 'utf8');
// 2026-05-19 Phase 2 split — read all 5 modules as one corpus.
const firestoreJs = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => fs.readFileSync(path.join(__dirname, '../src/data/' + f), 'utf8'))
  .join('\n\n');
const inspectHtml  = fs.readFileSync(path.join(__dirname, '../inspect.html'), 'utf8');
const defectsHtml  = fs.readFileSync(path.join(__dirname, '../defects.html'), 'utf8');

// ── Phase 7: manager.html ─────────────────────────────────────
check('manager.html: exists', !!managerHtml);
check('manager.html: override modal present', managerHtml.includes('overrideModal'));
check('manager.html: unlock modal present',   managerHtml.includes('unlockModal'));
check('manager.html: archive unit form',      managerHtml.includes('archiveUnitId'));
check('manager.html: audit log list',         managerHtml.includes('auditList'));
check('manager.html: openOverride function',  managerHtml.includes('openOverride'));
check('manager.html: confirmOverride function', managerHtml.includes('confirmOverride'));
check('manager.html: openUnlock function',    managerHtml.includes('openUnlock'));
check('manager.html: confirmUnlock function', managerHtml.includes('confirmUnlock'));
check('manager.html: handleArchiveUnit function', managerHtml.includes('handleArchiveUnit'));
check('manager.html: cloudFn_overrideResult callable', managerHtml.includes('cloudFn_overrideResult'));
check('manager.html: cloudFn_unlockInspection callable', managerHtml.includes('cloudFn_unlockInspection'));
check('manager.html: KPI submitted element',  managerHtml.includes('kpiSubmitted'));
check('manager.html: KPI final element',      managerHtml.includes('kpiFinal'));

// ── Phase 7: firestore.js manager functions ───────────────────
check('firestore.js: overrideInspectionResult defined', firestoreJs.includes('async function overrideInspectionResult'));
check('firestore.js: overrideInspectionResult VALID array', firestoreJs.includes("['pass', 'conditional_pass', 'fail']"));
check('firestore.js: overrideInspectionResult writes overallResultSource', firestoreJs.includes('manager_override'));
check('firestore.js: unlockInspection defined', firestoreJs.includes('async function unlockInspection'));
check('firestore.js: unlockInspection resets workflowStatus draft', firestoreJs.includes("workflowStatus: 'draft'"));
check('firestore.js: getAuditLogs defined', firestoreJs.includes('async function getAuditLogs'));
check('firestore.js: _appendAuditLog defined', firestoreJs.includes('function _appendAuditLog'));
check('firestore.js: overrideInspectionResult exported', firestoreJs.includes('overrideInspectionResult,') || firestoreJs.includes('overrideInspectionResult\n'));
check('firestore.js: unlockInspection exported', firestoreJs.includes('unlockInspection,') || firestoreJs.includes('unlockInspection\n'));
check('firestore.js: getAuditLogs exported', firestoreJs.includes('getAuditLogs,') || firestoreJs.includes('getAuditLogs\n'));

// ── Phase 9: Offline retry queue ─────────────────────────────
check('firestore.js: enqueuePendingWrite defined', firestoreJs.includes('function enqueuePendingWrite'));
check('firestore.js: processPendingQueue defined', firestoreJs.includes('async function processPendingQueue'));
check('firestore.js: getPendingQueueCount defined', firestoreJs.includes('function getPendingQueueCount'));
check('firestore.js: QUEUE_KEY constant', firestoreJs.includes('QUEUE_KEY'));
check('firestore.js: queue exported', firestoreJs.includes('enqueuePendingWrite,'));
check('firestore.js: processPendingQueue exported', firestoreJs.includes('processPendingQueue,'));

// ── Phase 9: inspect.html unsynced badge ─────────────────────
check('inspect.html: queueBadge element', inspectHtml.includes('queueBadge'));
check('inspect.html: updateQueueBadge function', inspectHtml.includes('function updateQueueBadge'));
check('inspect.html: online event listener', inspectHtml.includes("addEventListener('online'"));
check('inspect.html: offline event listener', inspectHtml.includes("addEventListener('offline'"));
check('inspect.html: photo fail enqueues write', inspectHtml.includes('enqueuePendingWrite'));

// ── Phase 5 / 6 regression ───────────────────────────────────
check('defects.html: exists',                   !!defectsHtml);
check('defects.html: advanceStatus function',   defectsHtml.includes('advanceStatus'));
check('defects.html: waive modal present',      defectsHtml.includes('waiveModal') || defectsHtml.includes('waive'));
check('inspect.html: sign-off overlay present', inspectHtml.includes('signOffOverlay'));
check('inspect.html: no overallStatus writes',  !inspectHtml.includes("overallStatus: 'pending'"));

// ── Summary ───────────────────────────────────────────────────
console.log(`\n${pass + fail} checks — ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
