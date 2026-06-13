// Firestore-rules unit-test harness — Phase 11.1
// Uses @firebase/rules-unit-testing against the Firebase Emulator.
// Run via: npm run check:rules
//
// Project ID `demo-*` keeps the emulator from contacting any real project.
//
// Naming convention: any file in this directory whose basename starts
// with `_` is treated as a non-test helper — Node 24's `--test` mode
// discovery is by-glob in newer versions, but the package.json script
// lists test files explicitly so the convention matters only for
// editor expectations and future contributors. Helpers go in
// `_*.mjs`; test files end in `.test.mjs`.

import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RULES_PATH = resolve(__dirname, '..', '..', 'firestore.rules');
const RULES = readFileSync(RULES_PATH, 'utf8');

// Node 24's `--test` runs each test file in its own worker process —
// previously we scoped projectId by `process.pid` so concurrent workers
// got their own emulator namespace. But the Storage emulator's
// `firestore.get()` lookups in storage.rules only resolve against the
// startup project ID (`--project demo-retail-rules-test`), so under
// pid-scoping the storage rule queried project `demo-retail-rules-test`
// while our test code seeded docs into project `demo-retail-rules-test-${pid}`
// → `Null value error` in every storage allow rule.
//
// Trade-off: every test file must keep its seed shapes consistent for
// any docId it shares with another file. Today all sharing is identical-
// shape (verified manually in /scrutinize follow-up #1) — if you add a
// seed, grep the other test files first.
const PROJECT_ID = 'demo-retail-rules-test';

let envSingleton = null;

export async function getEnv() {
  if (!envSingleton) {
    // Storage block opt-in: only the storage test file actually needs
    // the storage emulator wired into its env. Including the block in
    // every test worker serializes 11 parallel workers against the
    // storage emulator's single-threaded rule-upload endpoint and
    // exhausts the undici fetch timeout (HeadersTimeoutError after 5
    // min) on the last few workers in the queue. The flag below sniffs
    // `process.argv` — under Node 24 `--test`, each worker's argv lists
    // its own test file path.
    const needsStorage = process.argv.some((a) => a && a.includes('storage.test'));
    let storageBlock = undefined;
    if (needsStorage) {
      const STORAGE_RULES_PATH = resolve(__dirname, '..', '..', 'storage.rules');
      try {
        const STORAGE_RULES = readFileSync(STORAGE_RULES_PATH, 'utf8');
        storageBlock = { rules: STORAGE_RULES, host: '127.0.0.1', port: 9199 };
      } catch (_e) {
        // storage.rules missing → continue without storage; tests will
        // surface the error in their own way.
      }
    }
    envSingleton = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: RULES, host: '127.0.0.1', port: 8080 },
      ...(storageBlock ? { storage: storageBlock } : {}),
    });
  }
  return envSingleton;
}

export async function cleanupEnv() {
  if (envSingleton) {
    await envSingleton.cleanup();
    envSingleton = null;
  }
}

export async function clearAll() {
  const e = await getEnv();
  await e.clearFirestore();
}

export async function asUser(uid, claims = {}) {
  const e = await getEnv();
  return e.authenticatedContext(uid, claims).firestore();
}

export async function asGuest() {
  const e = await getEnv();
  return e.unauthenticatedContext().firestore();
}

// Storage variants — return the auth/guest context's storage handle.
// Used by tests/rules/storage.test.mjs.
export async function asUserStorage(uid, claimsObj = {}) {
  const e = await getEnv();
  return e.authenticatedContext(uid, claimsObj).storage();
}
export async function asGuestStorage() {
  const e = await getEnv();
  return e.unauthenticatedContext().storage();
}

// Seed the emulator with rules bypassed — used to plant docs that the
// later rule checks operate on.
export async function seed(fn) {
  const e = await getEnv();
  await e.withSecurityRulesDisabled(async (ctx) => {
    await fn(ctx.firestore());
  });
}

// Common claim profiles used across test files.
export const claims = {
  inspectorA: { organizationId: 'orgA', role: 'inspector' },
  managerA:   { organizationId: 'orgA', role: 'manager' },
  adminA:     { organizationId: 'orgA', role: 'admin' },
  contractorA:{ organizationId: 'orgA', role: 'contractor' },
  viewerA:    { organizationId: 'orgA', role: 'viewer' },
  inspectorB: { organizationId: 'orgB', role: 'inspector' },
  adminB:     { organizationId: 'orgB', role: 'admin' },
  anvinestAliasAdmin: { organizationId: 'org_anvinest_001', role: 'admin' },
  noOrg:      { role: 'inspector' },          // Phase 2.5 trap: missing org claim
  noRole:     { organizationId: 'orgA' },     // missing role claim
  bare:       {},                              // signed in, no claims at all
  // Phase A (2026-05-22) — Developer role profiles. `developer: true`
  // is an additive flag — the user still carries their normal org +
  // role claims. Two variants: one rooted in orgA (typical platform
  // owner whose home tenant is Anvinest) and one with no org claim
  // (bare developer — exercises the cross-tenant code path harder).
  developerA: { organizationId: 'orgA', role: 'admin', developer: true },
  developerBare: { developer: true },
  // 2026-06-13 — platform admin is the developer CLAIM, not org membership.
  // Every legit org_builtflow account carries developer:true (provisioning
  // invariant), so the fixture reflects that. builtflowNoDevClaim is the
  // illegitimate shape used to prove the decouple denies cross-tenant access.
  builtflowAdmin: { organizationId: 'org_builtflow', role: 'admin', developer: true },
  builtflowNoDevClaim: { organizationId: 'org_builtflow', role: 'admin' },
  developerRole: { organizationId: 'org_builtflow', role: 'developer', expiresAt: 0 },
  // 2026-06-03 (follow-up #2) — expiresAt tolerance, mirroring firestore.
  // expiredInspectorA: expiry in 1970 → must be DENIED on storage write.
  // futureInspectorA: expiry in ~2100 → must still be ALLOWED (proves the
  //   added check does not block a valid, unexpired token).
  expiredInspectorA: { organizationId: 'orgA', role: 'inspector', expiresAt: 1000 },
  futureInspectorA:  { organizationId: 'orgA', role: 'inspector', expiresAt: 4102444800000 },
  // 2026-06-03 (follow-up #2b) — expired developer. Pre-fix, storage
  // isDeveloper() ignored expiresAt, so this token could still READ cross-org
  // photos (read path short-circuits on isDeveloper()) even though firestore
  // denied it. Must be DENIED after the fix.
  expiredDeveloper:  { organizationId: 'org_builtflow', role: 'developer', expiresAt: 1000 },
};
