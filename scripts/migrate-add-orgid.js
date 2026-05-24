#!/usr/bin/env node
// Phase 2.5 - one-shot migration: stamp organizationId on existing
// unassigned docs in units / inspections / defects / auditLogs / projects.
//
// Safety:
//   - --dry-run prints intended changes, NO writes
//   - --org must match /^org_[a-z0-9_-]{2,32}$/
//   - Idempotent: docs that already have ANY non-empty organizationId are skipped
//   - --overwrite is available only for a deliberate bucket move
//   - Batched 400 writes per commit (Firestore limit is 500)
//   - Refuses to run without service-account credentials (GOOGLE_APPLICATION_CREDENTIALS)
//
// Usage:
//   1. Export Firestore first:  firebase firestore:export gs://<bucket>/backup-YYYYMMDD
//   2. Dry-run:                  node scripts/migrate-add-orgid.js --org=org_anvinest --dry-run
//   3. Real run:                 node scripts/migrate-add-orgid.js --org=org_anvinest
//   4. Deliberate reassignment:  node scripts/migrate-add-orgid.js --org=org_anvinest --overwrite
//
// Spec: docs/PHASE2_5_ORG_ISOLATION_SPEC.md

'use strict';

const COLLECTIONS = ['units', 'inspections', 'defects', 'auditLogs', 'projects', 'projectMembers', 'photos'];
const BATCH_SIZE  = 400;
const ORG_REGEX   = /^org_[a-z0-9_-]{2,32}$/;

function parseArgs(argv) {
  const args = { dryRun: false, org: null, overwrite: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--overwrite') args.overwrite = true;
    else if (a.startsWith('--org=')) args.org = a.slice(6);
    else if (a === '--org' && argv[i + 1]) { args.org = argv[i + 1]; i++; }
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else { console.error('Unknown arg:', a); printHelp(); process.exit(2); }
  }
  return args;
}

function printHelp() {
  console.log([
    'Usage: node scripts/migrate-add-orgid.js --org=<orgId> [--dry-run] [--overwrite]',
    '',
    '  --org=<orgId>   Required. Must match /^org_[a-z0-9_-]{2,32}$/',
    '  --dry-run       Print intended changes without writing',
    '  --overwrite     Also reassign docs that already have another organizationId',
    '',
    'Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path before running.'
  ].join('\n'));
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.org) { console.error('--org is required'); printHelp(); process.exit(2); }
  if (!ORG_REGEX.test(args.org)) {
    console.error('Invalid --org. Must match', ORG_REGEX);
    process.exit(2);
  }
  if (!args.dryRun && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error('GOOGLE_APPLICATION_CREDENTIALS not set. Refusing to run real writes.');
    console.error('Either set it to a service-account JSON path, or pass --dry-run.');
    process.exit(2);
  }

  // Lazy-require firebase-admin. Look at repo root first, then fall
  // back to functions/node_modules so a single `cd functions && npm
  // install` is enough — no extra root install needed.
  const path = require('path');
  let admin;
  try { admin = require('firebase-admin'); }
  catch (_) {
    try {
      admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
    } catch (e2) {
      console.error('firebase-admin not installed. Run: cd functions && npm install');
      process.exit(2);
    }
  }
  if (!admin.apps.length) admin.initializeApp();
  const db = admin.firestore();

  console.log('Phase 2.5 org-isolation migration');
  console.log('  target org:', args.org);
  console.log('  dry-run:   ', args.dryRun);
  console.log('  overwrite: ', args.overwrite);
  console.log('  collections:', COLLECTIONS.join(', '));
  console.log('');

  const totals = { updated: 0, skipped: 0, failed: 0 };

  for (const col of COLLECTIONS) {
    let updated = 0, skipped = 0, failed = 0;
    process.stdout.write('  ' + col.padEnd(18) + ' ');
    let snapshot;
    try {
      snapshot = await db.collection(col).get();
    } catch (e) {
      console.log('SKIP (read failed: ' + e.message + ')');
      continue;
    }
    if (snapshot.empty) { console.log('empty'); continue; }

    let batch = db.batch();
    let opCount = 0;
    for (const doc of snapshot.docs) {
      const data = doc.data();
      const existingOrg = data && typeof data.organizationId === 'string'
        ? data.organizationId.trim()
        : (data && data.organizationId ? String(data.organizationId).trim() : '');
      if (existingOrg && !args.overwrite) {
        skipped++; continue;
      }
      if (existingOrg === args.org) {
        skipped++; continue;
      }
      if (args.dryRun) {
        updated++;
      } else {
        batch.update(doc.ref, { organizationId: args.org });
        opCount++;
        updated++;
        if (opCount >= BATCH_SIZE) {
          try { await batch.commit(); }
          catch (e) { failed += opCount; updated -= opCount; }
          batch = db.batch(); opCount = 0;
        }
      }
    }
    if (!args.dryRun && opCount > 0) {
      try { await batch.commit(); }
      catch (e) { failed += opCount; updated -= opCount; }
    }
    console.log('updated=' + updated + ' skipped=' + skipped + ' failed=' + failed);
    totals.updated += updated;
    totals.skipped += skipped;
    totals.failed  += failed;
  }

  console.log('');
  console.log('Totals: updated=' + totals.updated + ' skipped=' + totals.skipped + ' failed=' + totals.failed);
  if (args.dryRun) console.log('(dry-run — no writes were made)');
  process.exit(totals.failed > 0 ? 1 : 0);
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
