// Audit (READ-ONLY) — find NON-developer accounts wrongly sitting in the PLATFORM
// org (org_builtflow). Such a member inherits platform-admin everywhere
// (isDeveloper() in firestore.rules + isPlatformAdminToken in functions) → it can
// read/write ACROSS every tenant (god-mode) and its data mixes with the platform's.
//
// Run against PROD with service-account creds (no writes — safe to run anytime):
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json \
//     node scripts/audit-builtflow-members.js
//
// Remediation for each offender (do via Manager UI or a one-off script):
//   • create/choose a real tenant for them, move their claim there (Update), OR
//   • Revoke them and let them re-sign-up FREE (cloudFn_selfProvision mints a
//     fresh org_<random> automatically), then migrate any data they own.
'use strict';

const admin = require('../functions/node_modules/firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();
const BUILTFLOW = 'org_builtflow';

function isDeveloperDoc(d) {
  return d.developer === true || d.role === 'developer';
}

(async function () {
  console.log('\n=== Audit: members of ' + BUILTFLOW + ' ===');
  const usersSnap = await db.collection('users').where('organizationId', '==', BUILTFLOW).get();
  const offenders = [];
  const devs = [];
  usersSnap.forEach(function (doc) {
    const d = doc.data() || {};
    (isDeveloperDoc(d) ? devs : offenders).push({
      uid: doc.id, email: d.email || '(no email)', role: d.role || '(none)',
      expiresAt: d.expiresAt, signupTier: d.signupTier
    });
  });

  console.log('\nLegit developer accounts (OK): ' + devs.length);
  devs.forEach(function (o) { console.log('  ✓ ' + o.email + '  [' + o.role + ']'); });

  console.log('\n⚠️  NON-developer accounts in ' + BUILTFLOW + ' (SHOULD BE ZERO): ' + offenders.length);
  offenders.forEach(function (o) {
    console.log('  ⚠️  ' + o.email + '  | role: ' + o.role + '  | tier: ' + (o.signupTier || '-') +
      '  | expiresAt: ' + (o.expiresAt || 0) + '  | uid: ' + o.uid);
  });

  console.log('\n=== Data stamped to ' + BUILTFLOW + ' (mixed with any offender data) ===');
  for (const col of ['units', 'inspections', 'defects']) {
    try {
      const snap = await db.collection(col).where('organizationId', '==', BUILTFLOW).get();
      console.log('  ' + col + ': ' + snap.size + ' doc(s)');
    } catch (e) {
      console.log('  ' + col + ': query failed — ' + (e && e.message));
    }
  }

  console.log('\nNext: remediate each ⚠️ offender (move to a fresh tenant or Revoke + re-signup free).');
  console.log('Going forward, cloudFn_approveUser now mints a fresh org for self-serve signups and');
  console.log('resolveManagedAccess rejects assigning a non-developer to ' + BUILTFLOW + '.\n');
  process.exit(0);
})().catch(function (e) { console.error('audit failed:', e); process.exit(1); });
