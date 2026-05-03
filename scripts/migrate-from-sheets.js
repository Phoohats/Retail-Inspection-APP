/**
 * Migration helper: Google Sheets / Apps Script → Core v3.1 localStorage
 *
 * Usage:
 *   1. Export your Sheets data as JSON (one array per sheet).
 *   2. Open the browser console on index.html.
 *   3. Paste and run:
 *        fetch('scripts/migrate-from-sheets.js')
 *          .then(r => r.text()).then(eval);
 *        migrateFromSheets(roomsJson, inspectionsJson);
 *
 * Or run as Node.js dry-run to validate shape:
 *   node scripts/migrate-from-sheets.js
 */

'use strict';

// ── Schema constants (must match firestore.js) ────────────────
const UNITS_KEY        = 'inspect_units_v31';
const INSPECTIONS_KEY  = 'inspect_inspections_v31';
const DEFECTS_KEY      = 'inspect_defects_v31';
const PROJECTS_KEY     = 'inspect_projects_v31';

// ── Helpers ───────────────────────────────────────────────────
function _uid(prefix) { return `${prefix}_migrated_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`; }
function _now() { return new Date().toISOString(); }
function _projectId(name) {
  return (name || 'default').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'default-project';
}

// ── Room / Unit migration ─────────────────────────────────────
function migrateRoom(row) {
  const projectName = row.project || row.projectName || row['โครงการ'] || 'Default Project';
  const projectId   = row.projectId || _projectId(projectName);
  const statusMap   = { 'ผ่าน':'pass', 'pass':'pass', 'ไม่ผ่าน':'fail', 'fail':'fail', 'รอตรวจ':'pending' };
  return {
    id:              row.id || _uid('unit'),
    projectId,
    projectName,
    project:         projectName,
    unitNumber:      row.unitNumber || row.unit || row['หมายเลขห้อง'] || '',
    building:        row.building   || row['อาคาร'] || '',
    floor:           Number(row.floor || row['ชั้น'] || 0),
    type:            row.type       || row['ประเภท'] || 'Other',
    contractNumber:  row.contractNumber || row['เลขสัญญา'] || '',
    scheduledDate:   row.scheduledDate  || row['วันนัด'] || '',
    currentRound:    Number(row.currentRound || row.round || 0),
    latestInspectionId: row.latestInspectionId || '',
    status:          statusMap[row.status] || statusMap[row['สถานะ']] || 'pending',
    isArchived:      Boolean(row.isArchived || row.archived),
    createdBy:       row.createdBy || 'migration',
    updatedBy:       'migration',
    createdAt:       row.createdAt || row.date || _now(),
    updatedAt:       _now()
  };
}

// ── Inspection migration ──────────────────────────────────────
function migrateInspection(row, unitIdMap) {
  const unitId = unitIdMap[row.roomId || row.unitId] || row.unitId || row.roomId || '';
  const resultMap = { 'ผ่าน':'pass', 'pass':'pass', 'ไม่ผ่าน':'fail', 'fail':'fail', 'ผ่านมีเงื่อนไข':'conditional_pass', 'pending':'pending' };
  const result = resultMap[row.overallResult || row.overallStatus || row.result || 'pending'] || 'pending';
  return {
    id:                row.id || _uid('insp'),
    unitId,
    roomId:            unitId,
    projectId:         row.projectId || 'default-project',
    templateId:        row.templateId || 'standard-retail',
    templateVersionId: row.templateVersionId || 'local-v1',
    round:             Number(row.round || row.currentRound || 1),
    inspectionType:    row.inspectionType || 'initial',
    handoverStage:     row.handoverStage || 'before',
    workflowStatus:    row.workflowStatus || (result !== 'pending' ? 'submitted' : 'draft'),
    isFinal:           Boolean(row.isFinal || row.signed),
    overallResult:     result,
    overallResultSource: row.overallResultSource || 'computed',
    inspectedBy:       row.inspectedBy || row.inspector || row['ผู้ตรวจ'] || '',
    inspectedAt:       row.inspectedAt || row.date || row['วันที่'] || _now().split('T')[0],
    notes:             row.notes || row.note || row['หมายเหตุ'] || '',
    ownerName:         row.ownerName || row.owner || row['ชื่อผู้รับ'] || '',
    items:             (row.items || []).map(migrateItem),
    totalItems:        Number(row.totalItems || (row.items || []).length || 0),
    passCount:         Number(row.passCount || 0),
    failCount:         Number(row.failCount || 0),
    naCount:           Number(row.naCount || 0),
    criticalFailCount: Number(row.criticalFailCount || 0),
    majorFailCount:    Number(row.majorFailCount || 0),
    minorFailCount:    Number(row.minorFailCount || 0),
    sign:              row.sign || {},
    createdBy:         row.createdBy || 'migration',
    updatedBy:         'migration',
    createdAt:         row.createdAt || row.date || _now(),
    updatedAt:         _now()
  };
}

function migrateItem(item) {
  const result = item.result || item.status || 'pending';
  return {
    id:       item.id || _uid('item'),
    category: item.category || '',
    name:     item.name || item.item || '',
    result,
    status:   result,
    severity: result === 'fail' ? (item.severity || 'minor') : null,
    note:     item.note || '',
    linkedDefectId: item.linkedDefectId || null,
    photos:   []
  };
}

// ── Main export ───────────────────────────────────────────────
function migrateFromSheets(roomsJson = [], inspectionsJson = []) {
  // Migrate units
  const units = roomsJson.map(migrateRoom);
  const unitIdMap = {};
  units.forEach(u => { unitIdMap[u.id] = u.id; });

  // Migrate inspections
  const inspections = inspectionsJson.map(r => migrateInspection(r, unitIdMap));

  // Derive projects
  const projectMap = {};
  units.forEach(u => { projectMap[u.projectId] = u.projectName; });
  const projects = Object.entries(projectMap).map(([id, name]) => ({
    id, name, code: id, type: 'retail', isActive: true,
    createdAt: _now(), updatedAt: _now()
  }));

  // Write to localStorage (browser only)
  if (typeof localStorage !== 'undefined') {
    const existing_units = JSON.parse(localStorage.getItem(UNITS_KEY) || '[]');
    const existing_insps = JSON.parse(localStorage.getItem(INSPECTIONS_KEY) || '[]');
    const merged_units = [...existing_units];
    const merged_insps = [...existing_insps];

    units.forEach(u => {
      const idx = merged_units.findIndex(e => e.id === u.id);
      if (idx >= 0) merged_units[idx] = u; else merged_units.push(u);
    });
    inspections.forEach(i => {
      const idx = merged_insps.findIndex(e => e.id === i.id);
      if (idx >= 0) merged_insps[idx] = i; else merged_insps.push(i);
    });

    localStorage.setItem(UNITS_KEY,       JSON.stringify(merged_units));
    localStorage.setItem(INSPECTIONS_KEY, JSON.stringify(merged_insps));
    localStorage.setItem(PROJECTS_KEY,    JSON.stringify(projects));

    console.log(`[Migration] units=${units.length}  inspections=${inspections.length}  projects=${projects.length}`);
    console.log('[Migration] Complete — reload the page to see migrated data.');
  }

  return { units, inspections, projects };
}

// ── Node.js dry-run ───────────────────────────────────────────
if (typeof module !== 'undefined' && require.main === module) {
  const sampleRoom = {
    id: 'unit_sample_1',
    unitNumber: 'A101',
    project: 'Sample Project',
    building: 'A',
    floor: 1,
    type: 'Condo',
    status: 'ผ่าน'
  };
  const sampleInsp = {
    id: 'insp_sample_1',
    unitId: 'unit_sample_1',
    inspectedBy: 'Test Inspector',
    overallResult: 'pass',
    items: [{ id: 'item_1', name: 'ประตู', result: 'pass', category: 'งานประตู' }]
  };

  const result = migrateFromSheets([sampleRoom], [sampleInsp]);

  let ok = true;
  if (!result.units[0] || result.units[0].unitNumber !== 'A101') { console.error('FAIL: unit unitNumber'); ok = false; }
  if (!result.units[0] || result.units[0].status !== 'pass')     { console.error('FAIL: unit status mapping'); ok = false; }
  if (!result.inspections[0] || result.inspections[0].overallResult !== 'pass') { console.error('FAIL: inspection overallResult'); ok = false; }
  if (!result.projects[0]) { console.error('FAIL: project derived'); ok = false; }

  if (ok) console.log('PASS: migrate-from-sheets dry-run OK');
  else { console.error('Migration dry-run had failures'); process.exit(1); }
}

if (typeof module !== 'undefined') module.exports = { migrateFromSheets, migrateRoom, migrateInspection };
