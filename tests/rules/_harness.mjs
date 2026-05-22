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

// Node 24's `--test` runs each test file in its own worker process. We
// scope the projectId by `process.pid` so concurrent workers don't share
// emulator state — without this, two files seeding the same docId race
// each other in a way that only flakes on multi-core machines.
const PROJECT_ID = `demo-retail-rules-test-${process.pid}`;

let envSingleton = null;

export async function getEnv() {
  if (!envSingleton) {
    envSingleton = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: RULES, host: '127.0.0.1', port: 8080 },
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
  inspectorB: { organizationId: 'orgB', role: 'inspector' },
  adminB:     { organizationId: 'orgB', role: 'admin' },
  noOrg:      { role: 'inspector' },          // Phase 2.5 trap: missing org claim
  noRole:     { organizationId: 'orgA' },     // missing role claim
  bare:       {},                              // signed in, no claims at all
};
