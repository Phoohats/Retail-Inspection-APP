// line-signin-m1-m4-20261201-checks.js — the 4 must-fix items from the
// independent review of LINE sign-in (17 Nov 2026), fixed 1 Dec 2026:
//   M1 signed-in people opening the app in LINE got stuck on the invite sheet
//   M2 an invite kept working after its issuer was removed / demoted
//   M3 a removed LINE user could never come back
//   M4 the code was burned before the account was set up
// The browser side of M1 was also run in real Chrome with fake Firebase + LIFF
// (session script, not in the repo); these checks only read the source.
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('../functions/lineSignIn');

let pass = 0; const fails = [];
function ok(name, cond, info) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name + (info ? ' :: ' + info : '')); } }

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);
const SUB = 'U' + 'b'.repeat(32);
const UID = 'line:' + SUB;
const canon = o => ({ org_a_001: 'org_a' })[o] || o;
const isPA = c => c.developer === true || c.role === 'developer' || c.organizationId === 'org_builtflow';
const OPTS = { canonicalize: canon, platformOrg: 'org_builtflow', isPlatformAdmin: isPA };
const inv = { organizationId: 'org_a', role: 'inspector', expiresAt: NOW + 86400000, usedBy: null, createdBy: 'adminA', createdByDeveloper: false };
const I = (claims, extra) => Object.assign({ claims: claims, revoked: false }, extra || {});
const CI = (issuer, i) => L.checkIssuer(issuer, i || inv, NOW, OPTS);

(async () => {
  // ── M2: issuer must still be allowed to issue the invite ──
  ok('M2 active admin of the same org → ok', CI(I({ role: 'admin', organizationId: 'org_a' })).ok);
  ok('M2 admin org stored as an alias (org_a_001) still matches', CI(I({ role: 'admin', organizationId: 'org_a_001' })).ok);
  ok('M2 issuer removed (users doc revoked) → invite_revoked', CI(I({ role: 'admin', organizationId: 'org_a' }, { revoked: true })).reason === 'invite_revoked');
  ok('M2 issuer claims cleared by revoke ({}) → invite_revoked', CI(I({})).reason === 'invite_revoked');
  ok('M2 issuer gone (deleted account, null) → invite_revoked', CI(null).reason === 'invite_revoked');
  ok('M2 issuer moved to another company → invite_revoked', CI(I({ role: 'admin', organizationId: 'org_b' })).reason === 'invite_revoked');
  ok('M2 admin demoted to inspector → invite_revoked', CI(I({ role: 'inspector', organizationId: 'org_a' })).reason === 'invite_revoked');
  ok('M2 manager may still issue inspector invites', CI(I({ role: 'manager', organizationId: 'org_a' })).ok);
  ok('M2 manager cannot have issued a manager invite', CI(I({ role: 'manager', organizationId: 'org_a' }), Object.assign({}, inv, { role: 'manager' })).reason === 'invite_revoked');
  ok('M2 issuer access expired → invite_revoked', CI(I({ role: 'admin', organizationId: 'org_a', expiresAt: NOW - 1 })).reason === 'invite_revoked');
  const devInv = Object.assign({}, inv, { createdByDeveloper: true, createdBy: 'dev1', role: 'admin' });
  ok('M2 developer invite with the developer still a developer → ok', CI(I({ developer: true, role: 'developer', organizationId: 'org_builtflow' }), devInv).ok);
  ok('M2 platform-org member counts as developer (same rule as isPlatformAdminToken)', CI(I({ role: 'admin', organizationId: 'org_builtflow' }), devInv).ok);
  ok('M2 developer invite after the issuer lost developer → invite_revoked (no lifetime access)', CI(I({ role: 'admin', organizationId: 'org_a' }), devInv).reason === 'invite_revoked');
  ok('M2 developer inspector invite, issuer now only an admin of that org → still refused (would carry lifetime access)',
    CI(I({ role: 'admin', organizationId: 'org_a' }), Object.assign({}, devInv, { role: 'inspector' })).reason === 'invite_revoked');

  // ── M4: same person can retry; nobody can replay a finished code ──
  ok('M4 code reserved for this uid is still usable by the same uid', L.checkInvite(Object.assign({}, inv, { usedBy: UID, reserved: true }), NOW, UID).ok);
  ok('M4 invite redeemed before this fix (usedBy, no reserved flag) cannot be replayed by its user', L.checkInvite(Object.assign({}, inv, { usedBy: UID }), NOW, UID).reason === 'invite_used');
  ok('M4 code reserved for someone else → invite_used', L.checkInvite(Object.assign({}, inv, { usedBy: UID }), NOW, 'line:Uother').reason === 'invite_used');
  ok('M4 finished code (done) → invite_used even for its own user', L.checkInvite(Object.assign({}, inv, { usedBy: UID, reserved: true, done: true }), NOW, UID).reason === 'invite_used');
  ok('M4 no uid given keeps the old strict rule', L.checkInvite(Object.assign({}, inv, { usedBy: UID }), NOW).reason === 'invite_used');

  // A small in-memory store that behaves like the production wiring:
  // redeem = checkInvite + reserve; provision = user doc + invite done in one step.
  function store(opts) {
    const invites = {}; const users = {}; const log = [];
    let provisionFails = (opts && opts.provisionFails) || 0;
    const d = {
      now: NOW, log, invites, users,
      verify: async () => ({ ok: true, sub: SUB, name: 'ช่างบี', picture: '' }),
      getUser: async (uid) => users[uid] || null,
      redeemInvite: async (hash, uid, now) => {
        const i = invites[hash]; const c = L.checkInvite(i, now, uid);
        if (!c.ok) return c;
        i.usedBy = uid; i.reserved = true; log.push('reserve'); return { ok: true, invite: Object.assign({}, i) };
      },
      provision: async (uid, i, prof, hash) => {
        if (provisionFails > 0) { provisionFails--; log.push('provision-fail'); throw new Error('tenant lookup timed out'); }
        users[uid] = { organizationId: i.organizationId, role: i.role, revoked: false };
        invites[hash].done = true; log.push('provision:' + hash.slice(0, 6));
      },
      createCustomToken: async (uid) => { log.push('token'); return 'CT-' + uid; }
    };
    return d;
  }
  const CODE = 'AB2C-DE3F'; const H = L.hashInviteCode(CODE);
  let d = store({ provisionFails: 1 }); d.invites[H] = Object.assign({}, inv);
  let r = await L.lineSignIn({ idToken: 'tok', inviteCode: CODE }, d);
  ok('M4 setup fails → error unavailable/provision_failed, no token', r.status === 'error' && r.code === 'unavailable' && r.reason === 'provision_failed' && !d.log.includes('token'), JSON.stringify(r));
  r = await L.lineSignIn({ idToken: 'tok', inviteCode: CODE }, d);
  ok('M4 same person retries with the same code → signed in', r.status === 'ok' && r.isNew, JSON.stringify(r) + ' ' + d.log.join());
  ok('M4 provision got the invite hash (to mark it done in the same batch)', d.log.includes('provision:' + H.slice(0, 6)) && d.invites[H].done === true);

  // review 2026-12-01: a failed read during redemption is temporary, not 'invalid code'
  const d2 = store(); d2.redeemInvite = async () => { throw new Error('auth/internal-error'); };
  r = await L.lineSignIn({ idToken: 'tok', inviteCode: 'ZZ2Z-ZZ3Z' }, d2);
  ok('redemption read fails (Auth hiccup) → error unavailable, not invite_invalid', r.status === 'error' && r.code === 'unavailable' && r.reason === 'redeem_failed', JSON.stringify(r));

  // ── M3: removed person comes back only with a NEW code ──
  d.users[UID].revoked = true; d.users[UID].organizationId = ''; d.users[UID].role = '';
  r = await L.lineSignIn({ idToken: 'tok' }, d);
  ok('M3 removed person opens the app → asked for a new code, no token', r.status === 'needs_invite' && r.reason === 'revoked');
  r = await L.lineSignIn({ idToken: 'tok', inviteCode: CODE }, d);
  ok('M3 removed person cannot replay their old code', r.status === 'invite_invalid' && r.reason === 'invite_used', JSON.stringify(r));
  const CODE2 = 'GH4J-KM5N'; d.invites[L.hashInviteCode(CODE2)] = Object.assign({}, inv);
  r = await L.lineSignIn({ idToken: 'tok', inviteCode: CODE2 }, d);
  ok('M3 removed person with a NEW code → back in, revoked cleared', r.status === 'ok' && d.users[UID].revoked === false, JSON.stringify(r));

  // ── production wiring ──
  const IDX = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');
  const block = (IDX.split('exports.cloudFn_lineSignIn = onCall')[1] || '').split('exports.cloudFn_createLineInvite')[0];
  ok('wiring M2: redemption reads the issuer fresh (users doc in the transaction + current custom claims)',
    /tx\.get\(db\.collection\("users"\)\.doc\(inv\.createdBy\)\)/.test(block) && /admin\.auth\(\)\.getUser\(inv\.createdBy\)\)\.customClaims/.test(block));
  ok('wiring M2: checkIssuer runs before the code is reserved, with the real org/admin rules',
    /lineAuth\.checkIssuer\(issuer, inv, now,\s*\{ canonicalize: canonicalOrgId, platformOrg: BUILTFLOW_ORG_ID, isPlatformAdmin: isPlatformAdminToken \}\)[\s\S]*?if \(!iss\.ok\) return iss;[\s\S]*?tx\.update\(ref, \{ usedBy: uid/.test(block));
  ok('wiring M3+M4: user doc (revoked:false) and invite done:true are written in ONE batch',
    /provision: async \(uid, inv, profile, inviteHash\)/.test(block)
      && /const batch = db\.batch\(\);[\s\S]*?batch\.set\(db\.collection\("users"\)\.doc\(uid\),[\s\S]*?revoked: false[\s\S]*?batch\.update\(db\.collection\(LINE_INVITES\)\.doc\(inviteHash\), \{ done: true[\s\S]*?await batch\.commit\(\);/.test(block)
      && !/await db\.collection\("users"\)\.doc\(uid\)\.set\(/.test(block));
  ok('wiring: provision failure surfaces as HttpsError unavailable', /result\.code === "unavailable" \? "unavailable"/.test(block));
  ok('wiring: the reservation is flagged (reserved: true) so old invites stay used', /tx\.update\(ref, \{ usedBy: uid, usedAt: FieldValue\.serverTimestamp\(\), reserved: true \}\)/.test(block));
  ok('wiring: only auth/user-not-found means the issuer is gone; other Auth errors are rethrown',
    /if \(e && e\.code === "auth\/user-not-found"\) issuerClaims = null; else throw e;/.test(block));
  const fnBody = name => (IDX.split('exports.' + name + ' = onCall')[1] || '').split('\nexports.')[0];
  ['cloudFn_approveUser', 'cloudFn_updateUserRole', 'adminSetUserClaims'].forEach(fn => ok('review: ' + fn + ' giving access clears an earlier removal (revoked:false)',
    /revoked: false, revokedAt: FieldValue\.delete\(\), revokedBy: FieldValue\.delete\(\), revokedReason: FieldValue\.delete\(\)/.test(fnBody(fn))));

  // ── client (M1) ──
  const LIFF = fs.readFileSync(path.join(__dirname, '..', 'src/auth/line-liff.js'), 'utf8');
  ok('M1 waits for the saved session before looking at currentUser', /await authReady\(auth\);\s*\n\s*if \(auth\.currentUser\) return;/.test(LIFF));
  ok('M1 anyone signed in is left alone (no LINE-only shortcut)', !/indexOf\('line:'\)/.test(LIFF));
  ok('M1 the sheet has a cancel button, and cancel ends the flow', /cancel\.textContent = 'ยกเลิก'/.test(LIFF) && /if \(!inviteCode\) return;/.test(LIFF));
  ok('M3 client explains a removed account', /res\.reason === 'revoked' \? MSG\.revoked/.test(LIFF));
  ok('M4 client offers the same code again after a server failure', /askInvite\(MSG\.failed, \{ value: inviteCode \}\)/.test(LIFF));
  ok('review: every call sends a fresh LINE ID token', /call\(\{ idToken: liff\.getIDToken\(\), inviteCode: inviteCode \}\)/.test(LIFF) && !/var idToken = liff\.getIDToken\(\)/.test(LIFF));
  ok('review: an expired/refused LINE token goes back through LINE login, not "same code"', /if \(\/unauthenticated\/\.test\(code\) && typeof liff\.logout === 'function'\) \{[\s\S]{0,140}liff\.login\(\{ redirectUri: location\.href \}\); return;/.test(LIFF));
  ok('review: "same code" retry only for temporary errors', /if \(!inviteCode \|\| !\/unavailable\|deadline-exceeded\|internal\/\.test\(code\)\) throw e;/.test(LIFF));
  ['index.html', 'inspect.html'].forEach(pg => ok('review: ' + pg + ' loads line-liff.js with the new cache key', /src\/auth\/line-liff\.js\?v=20261201-u2e/.test(fs.readFileSync(path.join(__dirname, '..', pg), 'utf8'))));

  console.log(`\n=== line-signin-m1-m4-20261201: ${pass} passed, ${fails.length} failed ===`);
  if (fails.length) process.exit(1);
})();
