const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const failures = [];
const warnings = [];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function exists(rel) {
  return fs.existsSync(path.join(root, rel));
}

function ok(name, condition, detail) {
  if (condition) {
    console.log(`[pass] ${name}`);
  } else {
    failures.push(`${name}: ${detail}`);
    console.error(`[fail] ${name}: ${detail}`);
  }
}

function warn(name, condition, detail) {
  if (condition) {
    console.log(`[pass] ${name}`);
  } else {
    warnings.push(`${name}: ${detail}`);
    console.warn(`[warn] ${name}: ${detail}`);
  }
}

function json(rel) {
  try {
    const parsed = JSON.parse(read(rel));
    console.log(`[pass] ${rel} parses as JSON`);
    return parsed;
  } catch (error) {
    failures.push(`${rel}: ${error.message}`);
    console.error(`[fail] ${rel}: ${error.message}`);
    return null;
  }
}

[
  '.gitignore',
  '.firebaserc',
  '.firebaserc.sample',
  '.env.example',
  'package.json',
  'firebase.json',
  'firestore.rules',
  'storage.rules',
  'firestore.indexes.json',
  'functions/package.json',
  'functions/index.js',
  'docs/GITHUB_FIREBASE_DEPLOYMENT.md',
  'docs/PRODUCTION_READINESS_CHECKLIST.md',
  'docs/PHASE_4_LOCAL_MVP_REPORT.md'
].forEach((rel) => ok(`${rel} exists`, exists(rel), 'missing release file'));

const firebaseJson = json('firebase.json');
const rootPackage = json('package.json');
const functionsPackage = json('functions/package.json');

if (firebaseJson) {
  const ignore = firebaseJson.hosting && firebaseJson.hosting.ignore || [];
  ok('Hosting ignores docs', ignore.includes('docs/**'), 'docs/** should not be public');
  ok('Hosting ignores functions source', ignore.includes('functions/**'), 'functions/** should not be public');
  ok('Hosting ignores tests', ignore.includes('tests/**'), 'tests/** should not be public');
  ok('Hosting ignores versions', ignore.includes('versions/**'), 'versions/** should not be public');
  ok('Hosting does not ignore runtime firebase config', !ignore.includes('src/config/firebase.js'), 'src/config/firebase.js must be hosted for Firebase mode');
}

if (rootPackage) {
  ok('Root package has check script', rootPackage.scripts && rootPackage.scripts.check, 'missing npm run check');
  ok('Root package has deploy script', rootPackage.scripts && rootPackage.scripts.deploy, 'missing npm run deploy');
}

if (functionsPackage) {
  ok('Functions package uses Node 20', functionsPackage.engines && functionsPackage.engines.node === '20', 'functions engines.node should be 20');
  ok('Functions package depends on firebase-admin', Boolean(functionsPackage.dependencies && functionsPackage.dependencies['firebase-admin']), 'firebase-admin dependency missing');
  ok('Functions package depends on firebase-functions', Boolean(functionsPackage.dependencies && functionsPackage.dependencies['firebase-functions']), 'firebase-functions dependency missing');
}

const gitignore = read('.gitignore');
ok('.gitignore excludes node_modules', gitignore.includes('node_modules/'), 'node_modules should be ignored');
ok('.gitignore excludes service account JSON', gitignore.includes('serviceAccount*.json') || gitignore.includes('firebase-adminsdk*.json'), 'service account patterns missing');
ok('.gitignore excludes versions/ backups', gitignore.includes('versions/'), 'versions/ pre-edit backups (zip + html) should not be committed');

const config = read('src/config/firebase.js');
warn('Firebase config uses a real (non-placeholder) project', !config.includes('YOUR_API_KEY') && !config.includes('YOUR_PROJECT_ID'), 'replace placeholders before Firebase deploy');

const firebaserc = read('.firebaserc');
warn('.firebaserc default project is configured', !firebaserc.includes('YOUR_PROJECT_ID') && !firebaserc.includes('your-firebase-project-id'), 'set real Firebase project before deploy');

if (failures.length) {
  console.error(`\nRelease readiness failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

if (warnings.length) {
  console.warn(`\nRelease readiness passed with warnings: ${warnings.length}`);
  warnings.forEach((item, index) => console.warn(`${index + 1}. ${item}`));
} else {
  console.log('\nRelease readiness passed with no warnings.');
}
