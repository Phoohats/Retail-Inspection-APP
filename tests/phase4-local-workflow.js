const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function createLocalStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    }
  };
}

function loadDataLayer() {
  const context = {
    console,
    window: {},
    localStorage: createLocalStorage(),
    USE_FIREBASE: false,
    db: null,
    auth: null,
    firebase: null,
    setTimeout,
    clearTimeout
  };
  vm.createContext(context);
  // 2026-05-19 Phase 2: load all 5 firestore modules in the correct
  // dependency order — firestore.js defines globals (constants,
  // helpers, normalizers, _queueWithTimeout, etc.), then units, then
  // defects, then inspections, then finals.
  ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
    .forEach(function(modFile) {
      vm.runInContext(
        fs.readFileSync(path.join(root, 'src/data', modFile), 'utf8'),
        context,
        { filename: 'src/data/' + modFile }
      );
    });
  return context.window;
}

function item(id, result, severity = null) {
  return {
    id,
    category: 'phase4-test',
    name: `Test item ${id}`,
    result,
    severity,
    note: result === 'fail' ? `${severity} issue` : '',
    photos: []
  };
}

async function createDraft(api, unit, items, suffix) {
  const inspection = await api.saveInspection({
    id: api.createInspectionId(),
    unitId: unit.id,
    projectId: unit.projectId,
    templateId: 'standard-retail',
    templateVersionId: 'local-v1',
    round: 1,
    inspectionType: 'initial',
    handoverStage: 'before',
    workflowStatus: 'draft',
    inspectedBy: 'Phase 4 Test Inspector',
    inspectedByUid: `tester-${suffix}`,
    inspectedAt: '2026-05-03',
    appointmentAt: '2026-05-03',
    items
  });
  assert.ok(inspection.id, 'draft inspection should have an id');
  assert.strictEqual(inspection.workflowStatus, 'draft', 'draft should remain draft before submit');
  assert.strictEqual(inspection.items.length, items.length, 'draft should keep embedded items');
  return inspection;
}

async function main() {
  const api = loadDataLayer();

  assert.strictEqual(typeof api.saveUnit, 'function', 'saveUnit exported');
  assert.strictEqual(typeof api.saveInspection, 'function', 'saveInspection exported');
  assert.strictEqual(typeof api.submitInspection, 'function', 'submitInspection exported');
  assert.strictEqual(typeof api.getDefects, 'function', 'getDefects exported');

  const unit = await api.saveUnit({
    unitNumber: 'PH4-101',
    projectName: 'Phase 4 Local Test',
    building: 'A',
    floor: 1,
    type: 'Shop',
    scheduledDate: '2026-05-03'
  });

  assert.ok(unit.id, 'unit should have id');
  assert.strictEqual(unit.status, 'pending', 'new unit starts pending');
  assert.strictEqual(unit.currentRound, 0, 'new unit starts at round 0');

  const project = await api.getProject(unit.projectId);
  assert.ok(project, 'project should be created or derived from saved unit');
  assert.strictEqual(project.name, 'Phase 4 Local Test', 'project name should match unit project');

  const pendingDraft = await createDraft(api, unit, [item('pending-01', 'pending')], 'pending');
  await assert.rejects(
    () => api.submitInspection(pendingDraft.id),
    /complete every checklist item/i,
    'submit should reject pending items'
  );

  const passDraft = await createDraft(api, unit, [
    item('pass-01', 'pass'),
    item('pass-02', 'na')
  ], 'pass');
  const passResult = await api.submitInspection(passDraft.id);
  assert.strictEqual(passResult.overallResult, 'pass', 'all pass/na should submit as pass');
  assert.strictEqual(passResult.defectCount, 0, 'pass inspection should not create defects');
  const unitAfterPass = await api.getUnitById(unit.id);
  assert.strictEqual(unitAfterPass.status, 'pass', 'unit status should update to pass');
  assert.strictEqual(unitAfterPass.latestInspectionId, passDraft.id, 'unit latestInspectionId should point to submitted inspection');

  const minorDraft = await createDraft(api, unit, [
    item('minor-01', 'fail', 'minor'),
    item('minor-02', 'pass')
  ], 'minor');
  const minorResult = await api.submitInspection(minorDraft.id);
  assert.strictEqual(minorResult.overallResult, 'conditional_pass', 'minor-only fails should submit as conditional_pass');
  assert.strictEqual(minorResult.defectCount, 1, 'minor fail should create one defect');
  const minorInspection = await api.getInspectionById(minorDraft.id);
  const linkedMinorItem = minorInspection.items.find((row) => row.id === 'minor-01');
  assert.ok(linkedMinorItem.linkedDefectId, 'failed item should receive linkedDefectId');
  const minorDefects = await api.getDefects({ inspectionId: minorDraft.id });
  assert.strictEqual(minorDefects.length, 1, 'minor inspection should have one queryable defect');
  assert.strictEqual(minorDefects[0].severity, 'minor', 'defect severity should mirror failed item');

  const majorDraft = await createDraft(api, unit, [
    item('major-01', 'fail', 'major'),
    item('major-02', 'pass')
  ], 'major');
  const majorResult = await api.submitInspection(majorDraft.id);
  assert.strictEqual(majorResult.overallResult, 'fail', 'major fail should submit as fail');
  assert.strictEqual(majorResult.defectCount, 1, 'major fail should create one defect');
  const unitAfterFail = await api.getUnitById(unit.id);
  assert.strictEqual(unitAfterFail.status, 'fail', 'unit status should update to fail');

  const allDefects = await api.getDefects({ unitId: unit.id });
  assert.strictEqual(allDefects.length, 2, 'unit should have two queryable defects across submitted failing inspections');

  console.log('Phase 2-4 local workflow checks passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
