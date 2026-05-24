#!/usr/bin/env node
// Phase 2.5 — admin helper to grant claims (organizationId + role) to a
// Firebase Auth user by email. Run locally with ADC credentials.
//
// Usage:
//   node scripts/admin-set-claims.js <email> [role] [organizationId]
//
//   role            inspector | manager | admin | contractor | viewer
//                   (default: inspector)
//   organizationId  org_anvinest by default
//
// Prerequisites:
//   1. User has already signed in once via Google on the live site
//      (so the Firebase Auth user record exists).
//   2. You are signed in via `gcloud auth application-default login`
//      with an account that has Firebase Admin permission on the
//      project.
//
// What it does:
//   - Looks up the user by email
//   - Sets custom claims { organizationId, role }
//   - Mirrors into users/{uid} doc for UI display
//   - Tells the user to sign out + sign in again to refresh their token

'use strict';

const path = require('path');
let admin;
try { admin = require('firebase-admin'); }
catch (_) {
  admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
}
if (!admin.apps.length) admin.initializeApp({ projectId: 'retail-inspection-app-9783d' });

const ALLOWED_ROLES = ['developer', 'admin', 'manager', 'inspector', 'contractor', 'viewer'];
const ORG_REGEX = /^org_[a-z0-9_-]{2,32}$/;

const [, , email, roleRaw = 'inspector', organizationIdRaw = 'org_anvinest'] = process.argv;
const role = String(roleRaw || 'inspector').toLowerCase();
const organizationId = role === 'developer' ? 'org_builtflow' : organizationIdRaw;

if (!email) {
  console.error('Usage: node scripts/admin-set-claims.js <email> [role] [organizationId]');
  console.error('  role: ' + ALLOWED_ROLES.join(' | '));
  console.error('  example: node scripts/admin-set-claims.js bob@example.com inspector');
  process.exit(2);
}
if (!ALLOWED_ROLES.includes(role)) {
  console.error('Bad role:', role, '— must be one of', ALLOWED_ROLES.join(','));
  process.exit(2);
}
if (!ORG_REGEX.test(organizationId)) {
  console.error('Bad organizationId:', organizationId, '— must match', ORG_REGEX);
  process.exit(2);
}

(async () => {
  let user;
  try { user = await admin.auth().getUserByEmail(email); }
  catch (e) {
    if (e.code === 'auth/user-not-found') {
      console.error('');
      console.error('  User ' + email + ' has not signed in yet.');
      console.error('  Ask them to:');
      console.error('    1. Open https://retail-inspection-app-9783d.web.app');
      console.error('    2. Click 🔑 Sign In + sign in with this email');
      console.error('  Then re-run this script.');
      process.exit(3);
    }
    throw e;
  }
  const claims = { organizationId, role };
  if (role === 'developer') {
    claims.developer = true;
    claims.expiresAt = 0;
  }
  await admin.auth().setCustomUserClaims(user.uid, claims);
  await admin.firestore().collection('users').doc(user.uid).set({
    organizationId, role, email,
    developer: role === 'developer' ? true : admin.firestore.FieldValue.delete(),
    expiresAt: role === 'developer' ? 0 : admin.firestore.FieldValue.delete(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedBy: 'admin-set-claims-script'
  }, { merge: true });
  const fresh = await admin.auth().getUser(user.uid);
  console.log('✓ claims set');
  console.log('  uid:    ' + user.uid);
  console.log('  email:  ' + email);
  console.log('  claims:', JSON.stringify(fresh.customClaims));
  console.log('');
  console.log('Tell ' + email + ' to sign out + sign in again to pick up the new role.');
})().catch(e => {
  console.error('FAIL:', e.code || '', e.message);
  process.exit(1);
});
