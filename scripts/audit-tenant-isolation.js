#!/usr/bin/env node
'use strict';

/*
 * Read-only Firestore tenant isolation audit.
 *
 * Usage:
 *   node scripts/audit-tenant-isolation.js
 *   node scripts/audit-tenant-isolation.js --org=org_anvinest --json
 *
 * The script never writes. It reports records that are missing
 * organizationId, have malformed organizationId, or (when --org is passed)
 * are outside the expected tenant bucket.
 */

const path = require('path');

const ORG_REGEX = /^org_[a-z0-9_-]{2,32}$/;
const TENANT_COLLECTIONS = [
  'units',
  'inspections',
  'defects',
  'auditLogs',
  'projects',
  'projectMembers',
  'photos'
];

function parseArgs(argv) {
  const args = {
    org: '',
    json: false,
    limit: 50,
    projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'retail-inspection-app-9783d'
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a.startsWith('--org=')) args.org = a.slice(6).trim();
    else if (a === '--org' && argv[i + 1]) { args.org = argv[i + 1].trim(); i++; }
    else if (a.startsWith('--project=')) args.projectId = a.slice(10).trim();
    else if (a === '--project' && argv[i + 1]) { args.projectId = argv[i + 1].trim(); i++; }
    else if (a.startsWith('--limit=')) args.limit = Math.max(1, Number(a.slice(8)) || 50);
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else { console.error('Unknown arg:', a); printHelp(); process.exit(2); }
  }
  if (args.org && !ORG_REGEX.test(args.org)) {
    console.error('Invalid --org. Must match', ORG_REGEX);
    process.exit(2);
  }
  return args;
}

function printHelp() {
  console.log([
    'Usage: node scripts/audit-tenant-isolation.js [--org=<orgId>] [--project=<projectId>] [--json] [--limit=50]',
    '',
    '  --org=<orgId>   Optional. Treat records outside this org as cross-tenant findings.',
    '  --project=<id>  Firebase project id. Defaults to retail-inspection-app-9783d.',
    '  --json          Print machine-readable JSON summary.',
    '  --limit=<n>     Max sample document ids per finding bucket.',
    '',
    'Requires GOOGLE_APPLICATION_CREDENTIALS or an ADC-authenticated environment.'
  ].join('\n'));
}

function requireAdmin(projectId) {
  let admin;
  try { admin = require('firebase-admin'); }
  catch (_) {
    try {
      admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
    } catch (e2) {
      console.error('firebase-admin not installed. Run npm install at repo root or in functions/.');
      process.exit(2);
    }
  }
  if (!admin.apps.length) admin.initializeApp(projectId ? { projectId } : undefined);
  return admin;
}

function pushSample(arr, value, limit) {
  if (arr.length < limit) arr.push(value);
}

async function auditCollection(db, col, args) {
  const result = {
    collection: col,
    total: 0,
    ok: 0,
    missingOrg: [],
    malformedOrg: [],
    outsideExpectedOrg: [],
    orgCounts: {}
  };
  const snap = await db.collection(col).get();
  snap.forEach((doc) => {
    result.total += 1;
    const data = doc.data() || {};
    const org = typeof data.organizationId === 'string'
      ? data.organizationId.trim()
      : (data.organizationId == null ? '' : String(data.organizationId).trim());
    if (!org) {
      pushSample(result.missingOrg, doc.id, args.limit);
      return;
    }
    result.orgCounts[org] = (result.orgCounts[org] || 0) + 1;
    if (!ORG_REGEX.test(org)) {
      pushSample(result.malformedOrg, doc.id + ' => ' + org, args.limit);
      return;
    }
    if (args.org && org !== args.org) {
      pushSample(result.outsideExpectedOrg, doc.id + ' => ' + org, args.limit);
      return;
    }
    result.ok += 1;
  });
  return result;
}

async function auditUsers(db, args) {
  const result = {
    collection: 'users',
    total: 0,
    activeWithoutOrg: [],
    pendingWithoutTenant: [],
    outsideExpectedOrg: [],
    orgCounts: {}
  };
  const snap = await db.collection('users').get();
  snap.forEach((doc) => {
    result.total += 1;
    const data = doc.data() || {};
    const org = String(data.organizationId || '').trim();
    const pendingOrg = String(data.pendingOrgId || '').trim();
    const active = data.pendingApproval === false || Boolean(data.role);
    const effectiveOrg = org || pendingOrg;
    if (org) result.orgCounts[org] = (result.orgCounts[org] || 0) + 1;
    if (active && !org) pushSample(result.activeWithoutOrg, doc.id, args.limit);
    if (!active && !effectiveOrg) pushSample(result.pendingWithoutTenant, doc.id, args.limit);
    if (args.org && org && org !== args.org) {
      pushSample(result.outsideExpectedOrg, doc.id + ' => ' + org, args.limit);
    }
  });
  return result;
}

function countFindings(results) {
  let n = 0;
  for (const r of results.collections) {
    n += r.missingOrg.length + r.malformedOrg.length + r.outsideExpectedOrg.length;
  }
  n += results.users.activeWithoutOrg.length;
  n += results.users.outsideExpectedOrg.length;
  return n;
}

function printHuman(results) {
  console.log('Tenant isolation audit');
  console.log('  expected org:', results.expectedOrg || '(any valid org)');
  console.log('  project:', results.projectId);
  console.log('');
  for (const r of results.collections) {
    console.log(r.collection + ': total=' + r.total + ' ok=' + r.ok);
    if (r.missingOrg.length) console.log('  missing organizationId:', r.missingOrg.join(', '));
    if (r.malformedOrg.length) console.log('  malformed organizationId:', r.malformedOrg.join(', '));
    if (r.outsideExpectedOrg.length) console.log('  outside expected org:', r.outsideExpectedOrg.join(', '));
  }
  console.log('');
  console.log('users: total=' + results.users.total);
  if (results.users.activeWithoutOrg.length) console.log('  active without organizationId:', results.users.activeWithoutOrg.join(', '));
  if (results.users.pendingWithoutTenant.length) console.log('  pending without tenant hint:', results.users.pendingWithoutTenant.join(', '));
  if (results.users.outsideExpectedOrg.length) console.log('  outside expected org:', results.users.outsideExpectedOrg.join(', '));
  console.log('');
  console.log('Findings:', results.findings);
  console.log('Recommended endpoint/rules regression: npm run check:rules && npm run check:functions');
}

async function main() {
  const args = parseArgs(process.argv);
  const admin = requireAdmin(args.projectId);
  const db = admin.firestore();
  const collections = [];
  for (const col of TENANT_COLLECTIONS) {
    collections.push(await auditCollection(db, col, args));
  }
  const users = await auditUsers(db, args);
  const results = {
    expectedOrg: args.org,
    projectId: args.projectId,
    scannedAt: new Date().toISOString(),
    collections,
    users
  };
  results.findings = countFindings(results);
  if (args.json) console.log(JSON.stringify(results, null, 2));
  else printHuman(results);
  process.exit(results.findings > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL:', e && e.stack ? e.stack : e);
  process.exit(1);
});
