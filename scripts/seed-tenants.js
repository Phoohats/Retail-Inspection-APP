#!/usr/bin/env node
/**
 * Phase B — Tenants collection seed script.
 *
 * Creates / merges the per-tenant metadata document used by
 * cloudFn_approveUser for default-role fallback when an admin
 * approves a user without specifying a role.
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json \
 *   node scripts/seed-tenants.js
 *
 * Idempotent — re-running is safe. To add a new tenant, edit the
 * TENANTS array below and re-run.
 *
 * Schema:
 *   tenants/{orgId} {
 *     name: string            — display name
 *     package: 'starter' | 'pro' | 'enterprise'
 *     defaultRole: string     — role used when approveUser omits role
 *     maxUsers: { inspector, manager, admin }  — package limits (future)
 *     createdAt, updatedAt
 *   }
 */
const admin = require('firebase-admin');

const TENANTS = [
  {
    id: 'org_anvinest',
    data: {
      name: 'Anvinest Retail',
      package: 'starter',
      defaultRole: 'inspector',
      maxUsers: { inspector: 50, manager: 5, admin: 2 },
      contactEmail: 'phoohats@gmail.com',
    },
  },
  // Add new tenants here as the platform grows.
];

async function main() {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error(
      'GOOGLE_APPLICATION_CREDENTIALS env var not set.\n' +
      '  Download service-account JSON from Firebase Console and re-run.'
    );
    process.exit(1);
  }

  admin.initializeApp();
  const db = admin.firestore();
  const FieldValue = admin.firestore.FieldValue;

  for (const t of TENANTS) {
    const ref = db.collection('tenants').doc(t.id);
    const existing = await ref.get();
    const isNew = !existing.exists;

    await ref.set({
      ...t.data,
      ...(isNew ? { createdAt: FieldValue.serverTimestamp() } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    console.log(`${isNew ? '✓ Created' : '↻ Updated'} tenants/${t.id}`);
  }

  console.log(`\nDone. ${TENANTS.length} tenant(s) seeded.`);
}

main().catch((e) => {
  console.error('Seed failed:', e);
  process.exit(1);
});
