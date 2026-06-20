// Regression: a Developer is lifetime (expiresAt=0) and must never be locked out
// by the access-expiry gate. Covers:
//   B — backend mints developer claims with expiresAt=0 + developer:true
//       (resolveManagedAccess), so the Manager "Update" path heals a drifted claim.
//   C — the client expired banner is developer-AWARE (offers a token refresh) but
//       does NOT bypass the gate (rules still reject a genuinely expired token, so a
//       blind bypass would only produce a silently-broken app).
// Static source contracts (no emulator). Run: node tests/developer-access-checks.js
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

// ── B: resolveManagedAccess forces developer → lifetime ──
ok('B: developer role mints expiresAt=0 + developer:true',
  /developerRole\)\s*\{[\s\S]{0,260}expiresAt\s*=\s*0/.test(fns)
    && /if \(developerRole\) claims\.developer = true/.test(fns),
  'resolveManagedAccess must set expiresAt=0 and developer:true for role=developer');
ok('B: updateUserRole routes through resolveManagedAccess',
  /cloudFn_updateUserRole = onCall[\s\S]{0,4000}resolveManagedAccess\(/.test(fns),
  'the Manager Update path must re-mint via resolveManagedAccess');

// ── C: client expired banner is developer-aware + does NOT bypass the gate ──
ok('C: expired banner detects developer',
  /mode === 'expired'[\s\S]{0,200}isDeveloper/.test(auth)
    || /isDeveloper = [\s\S]{0,80}claims\.developer === true[\s\S]{0,40}role === 'developer'/.test(auth),
  'expired branch must branch on isDeveloper');
ok('C: developer gets a token-refresh recovery (getIdToken(true))',
  /isDeveloper\)[\s\S]{0,1200}getIdToken\(true\)[\s\S]{0,160}reload\(\)/.test(auth),
  'developer expired branch must offer getIdToken(true) + reload, not a LINE-OA renew');
ok('C: the expiry GATE is still enforced (no blind bypass)',
  /const exp = Number\(claims\.expiresAt \|\| 0\);[\s\S]{0,120}if \(exp > 0 && Date\.now\(\) > exp\)/.test(auth),
  'the gate must remain — developers are recovered via refresh, NOT by skipping the check');

// ── Phase 1 (2026-06-20): self-serve TRIAL is OPEN (instant 30-day) with cheap
//    abuse brakes. Free stays open. The admin-gate block is KEPT so the trial can
//    be reinstated by flipping the flag back to false. ──
ok('P1: self-serve TRIAL is OPEN (flag flipped on)',
  /const SELF_SERVE_TRIAL_ENABLED = true/.test(fns),
  'SELF_SERVE_TRIAL_ENABLED must be true so a trial self-provisions instantly');
ok('P1: the admin-gate block is KEPT (reinstatable by flipping the flag back)',
  /if \(tier === "trial" && !SELF_SERVE_TRIAL_ENABLED\)\s*\{[\s\S]{0,140}reason: "trial-needs-approval"/.test(fns),
  'keep the gate block so flipping the flag back to false re-gates the trial');
ok('P1: free tier is NOT blocked (no unconditional self-provision gate)',
  !/if \(!SELF_PROVISION_ENABLED\)/.test(fns)
    && /tier === "trial" && !SELF_SERVE_TRIAL_ENABLED/.test(fns),
  'there must be no blanket self-provision close — the gate is tier=trial only');
ok('P1: trial gate sits AFTER idempotency guards (existing users unaffected)',
  /alreadyProvisioned: true[\s\S]{0,1200}if \(tier === "trial" && !SELF_SERVE_TRIAL_ENABLED\)/.test(fns),
  'the trial gate must come after the alreadyProvisioned returns');
ok('P1: disposable-email TRIAL downgrades to free (abuse brake, never hard-deny)',
  /DISPOSABLE_EMAIL_DOMAINS/.test(fns)
    && /DISPOSABLE_EMAIL_DOMAINS\.has\(_emailDomain\)[\s\S]{0,40}tier = "free"/.test(fns),
  'a disposable-email trial must be downgraded to free, not denied');
ok('P1: forensic provenance stamped on the tenant (signupIp + emailDomain)',
  /signupIp:\s*_signupIp/.test(fns) && /emailDomain:\s*_emailDomain/.test(fns),
  'tenant doc must record signupIp + emailDomain for farm-wave forensics');
ok('P1: client still handles a re-gated trial banner (flag-flip-back safety)',
  /prov\.reason === 'trial-needs-approval'/.test(auth)
    && /_gated \? 'pending' : 'provisionError'/.test(auth),
  'client must still render the pending banner if the trial is ever re-gated');

console.log('\n=== developer-access: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
