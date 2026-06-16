const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const failures = [];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(root, rel));
}

function pass(name) {
  console.log(`[pass] ${name}`);
}

function fail(name, detail) {
  failures.push(`${name}: ${detail}`);
  console.error(`[fail] ${name}: ${detail}`);
}

function assert(name, condition, detail) {
  if (condition) pass(name); else fail(name, detail);
}

function parseJson(rel) {
  try {
    const parsed = JSON.parse(read(rel));
    pass(`${rel} is valid JSON`);
    return parsed;
  } catch (error) {
    fail(`${rel} is valid JSON`, error.message);
    return null;
  }
}

const firebaseJson = parseJson('firebase.json');
const indexes = parseJson('firestore.indexes.json');

[
  'SKILL.md',
  'skills/update-program/SKILL.md',
  'docs/CORE_SCHEMA_V3_1.md',
  'docs/PHASE_STATUS.md',
  'docs/PROGRESS_LOG.md',
  'firestore.rules',
  'storage.rules',
  'functions/index.js',
  'functions/package.json',
  'src/data/firestore.js',
  'src/data/storage.js',
  'src/config/firebase.js'
].forEach((rel) => assert(`${rel} exists`, exists(rel), 'missing required Phase 1 file'));

if (firebaseJson) {
  const ignore = firebaseJson.hosting && firebaseJson.hosting.ignore || [];
  ['docs/**', 'functions/**', 'skills/**', 'scripts/**', 'tests/**', 'versions/**', 'modules/**', 'Update Program.md'].forEach((pattern) => {
    assert(`firebase hosting ignores ${pattern}`, ignore.includes(pattern), `${pattern} not found in hosting.ignore`);
  });
  assert('firebase hosting serves runtime firebase config', !ignore.includes('src/config/firebase.js'), 'src/config/firebase.js must be deployable');
  assert('firebase functions source configured', firebaseJson.functions && firebaseJson.functions.source === 'functions', 'functions.source should be "functions"');
  assert('firestore rules configured', firebaseJson.firestore && firebaseJson.firestore.rules === 'firestore.rules', 'firestore.rules missing');
  assert('storage rules configured', firebaseJson.storage && firebaseJson.storage.rules === 'storage.rules', 'storage.rules missing');
}

if (indexes) {
  const groups = (indexes.indexes || []).map((idx) => idx.collectionGroup);
  ['units', 'inspections', 'defects', 'auditLogs', 'photos', 'versions'].forEach((group) => {
    assert(`indexes include ${group}`, groups.includes(group), `${group} composite index not found`);
  });
  assert('indexes include 15 composite definitions', (indexes.indexes || []).length >= 15, 'expected at least 15 v3.1 indexes');
}

const skill = read('SKILL.md');
assert('root skill requires progress logging', skill.includes('Every change must update progress documentation'), 'progress logging rule missing');
assert('root skill references Update Program', skill.includes('skills/update-program/SKILL.md'), 'update-program skill not referenced');

const updateSkill = read('skills/update-program/SKILL.md');
assert('update-program skill includes TL1', updateSkill.includes('TL1'), 'TL1 workflow missing');
assert('update-program skill includes TL2', updateSkill.includes('TL2'), 'TL2 workflow missing');
assert('update-program skill includes TL3', updateSkill.includes('TL3'), 'TL3 workflow missing');
assert('update-program skill includes backup rule', updateSkill.includes('Create a backup before every meaningful code'), 'backup rule missing');

const firestoreRules = read('firestore.rules');
assert('firestore rules protect units collection', firestoreRules.includes('match /units/{unitId}'), 'units rule missing');
assert('firestore rules protect PII owner subdoc', firestoreRules.includes('match /pii/{docId}') && firestoreRules.includes('isManager()'), 'PII rule missing');
assert(
  'firestore rules deny client audit log writes',
  firestoreRules.includes('match /auditLogs/{logId}')
    && (firestoreRules.includes('allow create: if false') || firestoreRules.includes('allow create, update, delete: if false')),
  'audit log client create denial missing'
);
assert('firestore rules lock final inspections', firestoreRules.includes('isFinal') && firestoreRules.includes('lockedAt'), 'final lock fields missing');

const storageRules = read('storage.rules');
assert('storage rules use project/unit inspection path', storageRules.includes('/inspections/{projectId}/{unitId}/{inspectionId}/{itemId}/{fileName}'), 'inspection storage path missing');
assert('storage rules use project/unit signature path', storageRules.includes('/signatures/{projectId}/{unitId}/{inspectionId}/{fileName}'), 'signature storage path missing');
assert('storage rules disable client delete', storageRules.includes('allow delete: if false'), 'delete denial missing');

const functionsIndex = read('functions/index.js');
[
  'cloudFn_submitInspection',
  'cloudFn_signOffInspection',
  'cloudFn_overrideResult',
  'cloudFn_waiveDefect',
  'cloudFn_archiveUnit',
  'cloudFn_unlockInspection'
].forEach((name) => assert(`functions exports ${name}`, functionsIndex.includes(`exports.${name}`), `${name} missing`));
assert('functions use Firestore transactions', functionsIndex.includes('runTransaction'), 'runTransaction missing');

// 2026-05-19 Phase 2 split: concatenate all 5 firestore modules
const dataLayer = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => read('src/data/' + f))
  .join('\n\n');
assert('data layer uses units collection', dataLayer.includes("UNITS: 'units'"), 'units collection constant missing');
assert('data layer embeds items and creates defects', dataLayer.includes('linkedDefectId') && dataLayer.includes('DEFECTS'), 'defect linkage missing');
assert('data layer exposes compatibility aliases', dataLayer.includes('const getRooms = getUnits'), 'legacy alias missing');

const storageLayer = read('src/data/storage.js');
assert('storage helper treats storagePath as source of truth', storageLayer.includes('Source of truth: storagePath'), 'storagePath source comment missing');
assert('storage helper includes org/project/unit path', storageLayer.includes('inspections/${orgId}/${projectId}/${unitId}/${inspectionId}'), 'orgId-in-path upload path missing (2026-06-16: orgId prefix added so the storage rule gates on the path segment, not a non-dev-failing firestore.get)');
assert('storage helper supports signature upload', storageLayer.includes('uploadSignature'), 'uploadSignature missing');

if (failures.length) {
  console.error(`\nPhase 1 checks failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

console.log('\nPhase 1 checks passed.');
