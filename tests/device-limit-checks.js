// P2 — Device limit (2026-06-07). Static source contracts for the ≤3-device
// cap: registry transaction, DENY-4th, idempotent re-login, developer exempt,
// self-service removal, and the client gate that fails OPEN.
//
// Behavioural proof (3 allowed / 4th denied / remove frees a slot) lives in
// the emulator suite tests/functions/cloud-functions.test.js (npm run
// check:functions). This file is the no-emulator contract guard wired into
// `npm run check`. Run: node tests/device-limit-checks.js
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const fns = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const auth = fs.readFileSync(path.join(root, 'assets/js/anvinest-auth.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name); }
  else { fail++; console.error('[FAIL] ' + name + ' — ' + (detail || '')); }
}

// ── functions/index.js — registry + atomic cap ──
ok('cap constant MAX_DEVICES = 3',
  /const MAX_DEVICES = 3\b/.test(fns));
ok('deviceId validated against a strict regex',
  /DEVICE_ID_REGEX = \/\^\[A-Za-z0-9_-\]\{8,64\}\$\//.test(fns));
ok('registerDevice exported as a callable',
  /exports\.cloudFn_registerDevice = onCall\(/.test(fns));
ok('enforcement uses a transaction (atomic — no race to 4)',
  /cloudFn_registerDevice[\s\S]{0,1500}db\.runTransaction\(/.test(fns));
ok('4th device DENIED, not added (allowed:false + reason device-limit)',
  /count >= MAX_DEVICES[\s\S]{0,200}allowed: false[\s\S]{0,120}reason: "device-limit"/.test(fns));
ok('known device refreshed + allowed (idempotent re-login)',
  /if \(devices\[deviceId\]\)[\s\S]{0,600}allowed: true, known: true/.test(fns));
ok('developer / platform admin is exempt from the cap',
  /cloudFn_registerDevice[\s\S]{0,500}isPlatformAdminToken\(token\)[\s\S]{0,120}exempt: true/.test(fns));
ok('pending user (no org/role) is a no-op pass',
  /cloudFn_registerDevice[\s\S]{0,900}!token\.organizationId \|\| !token\.role[\s\S]{0,120}pending: true/.test(fns));
ok('listDevices + removeDevice exported (self-service management)',
  /exports\.cloudFn_listDevices = onCall\(/.test(fns)
    && /exports\.cloudFn_removeDevice = onCall\(/.test(fns));
ok('removeDevice deletes the map key (FieldValue.delete)',
  /cloudFn_removeDevice[\s\S]{0,500}FieldValue\.delete\(\)/.test(fns));

// ── anvinest-auth.js — client gate ──
ok('stable deviceId persisted in localStorage (inspect_device_id)',
  /function _deviceId\(/.test(auth) && /inspect_device_id/.test(auth));
ok('auth flow calls cloudFn_registerDevice',
  /httpsCallable\('cloudFn_registerDevice'\)/.test(auth));
ok('blocked (allowed===false) shows the device-limit banner',
  /data\.allowed === false[\s\S]{0,160}'device-limit'/.test(auth));
ok('showWaitingBanner has a device-limit mode with self-removal buttons',
  /mode === 'device-limit'/.test(auth)
    && /httpsCallable\('cloudFn_removeDevice'\)/.test(auth));
ok('device gate FAILS OPEN on error (never locks a user out)',
  /catch[\s\S]{0,160}registerDevice[\s\S]{0,120}hideWaitingBanner\(\)/.test(auth));
ok('no stable deviceId (storage blocked) → skip the cap (fail open, no loop)',
  /function _deviceId\([\s\S]{0,800}localStorage\.getItem\(k\) === v \? v : ''/.test(auth)
    && /var did = _deviceId\(\);[\s\S]{0,160}if \(!did\)[\s\S]{0,60}hideWaitingBanner\(\)/.test(auth));
ok('device gate wired into the has-org-claim (non-expired) branch',
  /_enforceDeviceLimit\(user, claims\)/.test(auth));

console.log('\n=== device-limit: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
