#!/usr/bin/env node
'use strict';

/*
 * Patch existing developer accounts to lifetime access.
 *
 * Finds Firebase Auth users whose custom claims indicate developer access
 * (`developer:true` or `role:"developer"`), sets expiresAt=0, ensures
 * role="developer" and developer=true, and mirrors the same state into
 * /users/{uid}. Default is dry-run; pass --apply to write.
 *
 * Usage:
 *   node scripts/patch-developer-lifetime.js
 *   node scripts/patch-developer-lifetime.js --apply
 */

const path = require('path');

let admin;
try { admin = require('firebase-admin'); }
catch (_) {
  admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
}

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT
  || process.env.GCLOUD_PROJECT
  || process.env.FIREBASE_PROJECT_ID
  || 'retail-inspection-app-9783d';
const BUILTFLOW_ORG_ID = 'org_builtflow';

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });

function parseArgs(argv) {
  const args = { apply: false, limit: 1000 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') args.apply = true;
    else if (a.startsWith('--limit=')) args.limit = Math.max(1, Number(a.slice(8)) || 1000);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/patch-developer-lifetime.js [--apply] [--limit=1000]');
      process.exit(0);
    } else {
      console.error('Unknown arg:', a);
      process.exit(2);
    }
  }
  return args;
}

function isDeveloperUser(user) {
  const c = user.customClaims || {};
  return c.developer === true || c.role === 'developer';
}

async function main() {
  const args = parseArgs(process.argv);
  const auth = admin.auth();
  const db = admin.firestore();
  let pageToken;
  let scanned = 0;
  let matched = 0;
  let changed = 0;

  console.log('Developer lifetime patch');
  console.log('  project:', PROJECT_ID);
  console.log('  mode:', args.apply ? 'APPLY' : 'DRY-RUN');
  console.log('');

  do {
    const page = await auth.listUsers(args.limit, pageToken);
    for (const user of page.users) {
      scanned += 1;
      if (!isDeveloperUser(user)) continue;
      matched += 1;
      const oldClaims = user.customClaims || {};
      const newClaims = Object.assign({}, oldClaims, {
        organizationId: BUILTFLOW_ORG_ID,
        role: 'developer',
        developer: true,
        expiresAt: 0
      });
      const needsPatch =
        oldClaims.organizationId !== BUILTFLOW_ORG_ID ||
        oldClaims.role !== 'developer' ||
        oldClaims.developer !== true ||
        Number(oldClaims.expiresAt || 0) !== 0;

      console.log((needsPatch ? 'PATCH ' : 'OK    ') +
        (user.email || user.uid) + ' ' + JSON.stringify(oldClaims) +
        ' => ' + JSON.stringify(newClaims));

      if (needsPatch && args.apply) {
        await auth.setCustomUserClaims(user.uid, newClaims);
        await db.collection('users').doc(user.uid).set({
          organizationId: BUILTFLOW_ORG_ID,
          role: 'developer',
          developer: true,
          expiresAt: 0,
          updatedBy: 'patch-developer-lifetime',
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      }
      if (needsPatch) changed += 1;
    }
    pageToken = page.pageToken;
  } while (pageToken);

  console.log('');
  console.log('Scanned=' + scanned + ' developerMatched=' + matched + ' needsPatch=' + changed);
  if (!args.apply) console.log('Dry-run only. Re-run with --apply to write.');
}

main().catch((e) => {
  console.error('FAIL:', e.code || '', e.message || e);
  process.exit(1);
});
