#!/usr/bin/env node
'use strict';

/*
 * Register / list / remove the platform-owner LINE userId(s) that receive a
 * push notification when a customer self-provisions a new tenant
 * (cloudFn_onTenantCreated reads platform/notifications.ownerLineUserIds).
 *
 * This is admin-only on purpose: signup notifications contain customer PII
 * (name + email), so the target list must NEVER be self-serve.
 *
 * Get your userId first: open the LINE OA chat and send "myid" — the bot
 * replies with your LINE userId (starts with "U...").
 *
 * Usage:
 *   node scripts/set-owner-line-id.js --list
 *   node scripts/set-owner-line-id.js U0123456789abcdef0123456789abcdef   # add
 *   node scripts/set-owner-line-id.js --remove U0123...                    # remove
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

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const DOC = 'platform/notifications';

function isLineUserId(s) {
  return typeof s === 'string' && /^U[0-9a-f]{32}$/i.test(s.trim());
}

async function main() {
  const argv = process.argv.slice(2);
  const ref = db.doc(DOC);

  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage:\n  node scripts/set-owner-line-id.js --list\n  node scripts/set-owner-line-id.js <Uxxxx...>        # add\n  node scripts/set-owner-line-id.js --remove <Uxxxx...>');
    return;
  }

  if (argv.includes('--list') || argv.length === 0) {
    const snap = await ref.get();
    const list = (snap.exists && snap.data() && snap.data().ownerLineUserIds) || [];
    console.log('ownerLineUserIds (' + list.length + '):');
    list.forEach(function (id) { console.log('  ' + id); });
    if (!list.length) console.log('  (none — add one with: node scripts/set-owner-line-id.js <Uxxxx...>)');
    return;
  }

  const removeIdx = argv.indexOf('--remove');
  if (removeIdx !== -1) {
    const id = (argv[removeIdx + 1] || '').trim();
    if (!isLineUserId(id)) { console.error('Invalid LINE userId: ' + id); process.exit(1); }
    await ref.set({ ownerLineUserIds: FieldValue.arrayRemove(id), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    console.log('Removed ' + id);
    return;
  }

  const id = (argv[0] || '').trim();
  if (!isLineUserId(id)) {
    console.error('Invalid LINE userId: "' + id + '"  (expected "U" + 32 hex chars — send "myid" to the LINE OA to get yours)');
    process.exit(1);
  }
  await ref.set({ ownerLineUserIds: FieldValue.arrayUnion(id), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log('Added ' + id + ' to ' + DOC + '.ownerLineUserIds');
}

main().then(function () { process.exit(0); }).catch(function (e) {
  console.error('error:', e && e.message);
  process.exit(1);
});
