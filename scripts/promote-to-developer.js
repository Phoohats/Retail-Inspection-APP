#!/usr/bin/env node
/**
 * One-off platform-owner bootstrap script.
 *
 * Promotes a Firebase Auth user to "developer" — a system-level role
 * that bypasses tenant boundaries across firestore.rules + storage.rules
 * + functions/index.js. The flag is ADDITIVE: the user keeps their
 * existing organizationId + role claims (for normal in-org work) and
 * gains `developer: true` (for cross-tenant tooling).
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json \
 *   node scripts/promote-to-developer.js <uid>
 *
 *   # or supply email instead of UID — the script will resolve it:
 *   GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json \
 *   node scripts/promote-to-developer.js phoohats@gmail.com
 *
 * Demote with --revoke:
 *   node scripts/promote-to-developer.js <uid> --revoke
 *
 * The script requires a service account JSON from the Firebase Console
 * (Project Settings → Service Accounts → Generate new private key).
 * Do NOT commit that file — it's already in .gitignore as
 * `serviceAccount*.json` per Phase 2.5.
 *
 * After running, the user MUST sign out and back in for the new token
 * to pick up the developer flag.
 */
const admin = require('firebase-admin');

const REVOKE_FLAG = '--revoke';

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const revoke = process.argv.includes(REVOKE_FLAG);

  if (args.length !== 1) {
    console.error('Usage: node scripts/promote-to-developer.js <uid-or-email> [--revoke]');
    process.exit(1);
  }
  const target = args[0];

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error(
      'GOOGLE_APPLICATION_CREDENTIALS env var not set.\n' +
      '  Download service-account JSON from Firebase Console →\n' +
      '  Project Settings → Service Accounts → Generate new private key.\n' +
      '  Then re-run with:\n' +
      '    GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json node ' +
      'scripts/promote-to-developer.js <uid>'
    );
    process.exit(1);
  }

  admin.initializeApp();

  // Resolve UID — accept either a UID or an email.
  let user;
  try {
    user = target.includes('@')
      ? await admin.auth().getUserByEmail(target)
      : await admin.auth().getUser(target);
  } catch (e) {
    console.error(`Could not find user "${target}":`, e.message);
    process.exit(1);
  }

  const existing = user.customClaims || {};
  let newClaims;

  if (revoke) {
    // Demote: strip developer flag, preserve everything else.
    if (!existing.developer) {
      console.log(`User ${user.uid} (${user.email}) is not a developer. Nothing to do.`);
      process.exit(0);
    }
    newClaims = { ...existing };
    delete newClaims.developer;
    console.log(`Revoking developer flag for ${user.uid} (${user.email})…`);
  } else {
    // Promote: add developer flag, default to lifetime expiry.
    newClaims = {
      organizationId: existing.organizationId || '',
      role: existing.role || 'admin',
      expiresAt: 0, // developers default to lifetime
      ...existing,
      developer: true,
    };
    console.log(`Promoting ${user.uid} (${user.email}) to developer…`);
  }

  await admin.auth().setCustomUserClaims(user.uid, newClaims);

  console.log('✓ Done.');
  console.log('Resulting claims:', JSON.stringify(newClaims, null, 2));
  console.log(
    '\n⚠️  The user must SIGN OUT and SIGN BACK IN for the new token\n' +
    '   to pick up the change. Firebase ID tokens are cached for up to\n' +
    '   1 hour client-side.'
  );
}

main().catch((e) => {
  console.error('Promotion failed:', e);
  process.exit(1);
});
