// functions-line-signin-checks.js — LINE sign-in (plan 2.1 D2, 2026-11-17).
// Every path of functions/lineSignIn.js with fakes for LINE, Firestore and
// Auth, plus the production wiring in functions/index.js.
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('../functions/lineSignIn');

let pass = 0; const fails = [];
function ok(name, cond, info) { if (cond) { pass++; console.log('PASS: ' + name); } else { fails.push(name); console.log('FAIL: ' + name + (info ? ' :: ' + info : '')); } }

const CH = '2001234567';
const SUB = 'U' + 'a'.repeat(32);
const NOW = Date.UTC(2026, 10, 17, 9, 0, 0);
const TOKEN = 'eyJ' + 'x'.repeat(60);
function fakeLine(answer, status) {
  const calls = [];
  const f = async (url, opts) => { calls.push({ url, opts }); return { ok: (status || 200) < 300, json: async () => answer }; };
  f.calls = calls; return f;
}
const good = { iss: 'https://access.line.me', sub: SUB, aud: CH, exp: NOW / 1000 + 600, iat: NOW / 1000, name: 'ช่างเอ', picture: 'https://profile.line-scdn.net/x' };

(async () => {
  // ── verifyLineIdToken ──
  let f = fakeLine(good);
  let v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: f, now: NOW });
  ok('valid token verifies and returns the LINE user id', v.ok && v.sub === SUB && v.name === 'ช่างเอ', JSON.stringify(v));
  const c = f.calls[0];
  ok('asks LINE: POST /oauth2/v2.1/verify, form body with id_token + OUR client_id',
    c.url === 'https://api.line.me/oauth2/v2.1/verify' && c.opts.method === 'POST'
      && c.opts.headers['Content-Type'] === 'application/x-www-form-urlencoded'
      && /(^|&)id_token=/.test(c.opts.body) && new RegExp('(^|&)client_id=' + CH + '($|&)').test(c.opts.body), JSON.stringify(c.opts));
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: fakeLine({ error: 'invalid_request', error_description: 'Invalid IdToken Audience.' }, 400), now: NOW });
  ok('LINE refusal (token for another channel) → not signed in, reason kept', !v.ok && v.reason === 'Invalid IdToken Audience.');
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: fakeLine(Object.assign({}, good, { aud: '1999999999' })), now: NOW });
  ok('defence in depth: wrong aud in the answer is refused', !v.ok && v.reason === 'wrong_audience');
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: fakeLine(Object.assign({}, good, { iss: 'https://evil.example' })), now: NOW });
  ok('wrong issuer refused', !v.ok && v.reason === 'wrong_issuer');
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: fakeLine(Object.assign({}, good, { exp: NOW / 1000 - 1 })), now: NOW });
  ok('expired refused', !v.ok && v.reason === 'expired');
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: fakeLine(Object.assign({}, good, { sub: '../users/admin' })), now: NOW });
  ok('odd subject refused (uid stays line:U + 32 hex)', !v.ok && v.reason === 'bad_subject');
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: '', fetch: fakeLine(good), now: NOW });
  ok('channel id not configured → refused before calling LINE', !v.ok && v.reason === 'channel_not_configured');
  v = await L.verifyLineIdToken({ idToken: 'x', channelId: CH, fetch: fakeLine(good), now: NOW });
  ok('missing/short token refused', !v.ok && v.reason === 'no_id_token');
  v = await L.verifyLineIdToken({ idToken: TOKEN, channelId: CH, fetch: async () => { throw new Error('net'); }, now: NOW });
  ok('LINE unreachable → unavailable (not a crash)', !v.ok && v.code === 'unavailable');

  // ── invite codes ──
  const code = L.newInviteCode();
  ok('invite code: 8 easy chars as XXXX-XXXX, no 0/O/1/I/L', /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(code), code);
  ok('codes are stored only as a hash; typing with spaces/lowercase still matches',
    L.hashInviteCode('ab2c-de3f') === L.hashInviteCode(' AB2C DE3F ') && L.hashInviteCode('AB2CDE3F') !== 'AB2CDE3F' && /^[0-9a-f]{64}$/.test(L.hashInviteCode('AB2CDE3F')));
  const inv = { organizationId: 'org_anvinest', role: 'inspector', expiresAt: NOW + 1000, usedBy: null };
  ok('fresh invite ok', L.checkInvite(inv, NOW).ok);
  ok('used invite refused', L.checkInvite(Object.assign({}, inv, { usedBy: 'line:U1' }), NOW).reason === 'invite_used');
  ok('expired invite refused', L.checkInvite(Object.assign({}, inv, { expiresAt: NOW }), NOW).reason === 'invite_expired');
  ok('developer invite refused even if stored', L.checkInvite(Object.assign({}, inv, { role: 'developer' }), NOW).reason === 'invite_invalid');

  // ── who may invite ──
  const canon = o => ({ org_anvinest_001: 'org_anvinest' })[o] || o;
  const P = (caller, req) => L.planInvite(caller, req, { canonicalize: canon, platformOrg: 'org_builtflow' });
  ok('admin invites an inspector into own org', P({ role: 'admin', organizationId: 'org_anvinest_001' }, { role: 'inspector' }).organizationId === 'org_anvinest');
  ok('admin cannot invite another admin', P({ role: 'admin', organizationId: 'org_a' }, { role: 'admin' }).reason === 'role_not_allowed');
  ok('admin cannot invite into another org', P({ role: 'admin', organizationId: 'org_a' }, { role: 'inspector', organizationId: 'org_b' }).organizationId === 'org_a');
  ok('manager can invite inspectors only (not managers)', P({ role: 'manager', organizationId: 'org_a' }, { role: 'manager' }).reason === 'role_not_allowed');
  ok('inspector cannot invite', P({ role: 'inspector', organizationId: 'org_a' }, { role: 'inspector' }).reason === 'role_cannot_invite');
  ok('nobody can invite a developer (not even a developer)', P({ role: 'developer', developer: true, organizationId: 'org_builtflow' }, { role: 'developer', organizationId: 'org_a' }).reason === 'role_not_allowed');
  ok('nobody can invite into the platform org org_builtflow (it would mean platform admin)',
    P({ role: 'developer', developer: true, organizationId: 'org_builtflow' }, { role: 'inspector' }).reason === 'platform_org'
      && P({ role: 'developer', developer: true, organizationId: 'org_builtflow' }, { role: 'admin', organizationId: 'org_builtflow' }).reason === 'platform_org');
  ok('developer can invite an admin into a customer org', P({ role: 'developer', developer: true, organizationId: 'org_builtflow' }, { role: 'admin', organizationId: 'org_a' }).organizationId === 'org_a');

  // ── the sign-in decision ──
  function deps(over) {
    const log = [];
    const d = Object.assign({
      now: NOW, log,
      verify: async () => ({ ok: true, sub: SUB, name: 'ช่างเอ', picture: '' }),
      getUser: async () => null,
      redeemInvite: async (hash, uid) => { log.push('redeem:' + uid); return { ok: true, invite: inv }; },
      provision: async (uid, i, prof) => { log.push('provision:' + uid + ':' + i.role + ':' + prof.name); },
      createCustomToken: async (uid) => { log.push('token:' + uid); return 'CT-' + uid; }
    }, over || {});
    return d;
  }
  let d = deps({ getUser: async () => ({ organizationId: 'org_a', role: 'inspector' }) });
  let r = await L.lineSignIn({ idToken: TOKEN }, d);
  ok('known user → custom token for uid line:<sub>, no invite needed', r.status === 'ok' && r.token === 'CT-line:' + SUB && !r.isNew && !d.log.some(x => /redeem|provision/.test(x)));
  d = deps(); r = await L.lineSignIn({ idToken: TOKEN }, d);
  ok('new user without a code → needs_invite (no token, nothing written)', r.status === 'needs_invite' && d.log.length === 0);
  d = deps(); r = await L.lineSignIn({ idToken: TOKEN, inviteCode: 'ab2c-de3f' }, d);
  ok('new user with a good code → redeem, provision, token (in that order)', r.status === 'ok' && r.isNew
    && d.log.join() === 'redeem:line:' + SUB + ',provision:line:' + SUB + ':inspector:ช่างเอ,token:line:' + SUB, d.log.join());
  d = deps({ redeemInvite: async () => ({ ok: false, reason: 'invite_used' }) }); r = await L.lineSignIn({ idToken: TOKEN, inviteCode: 'AB2CDE3F' }, d);
  ok('used code → invite_invalid, no provision, no token', r.status === 'invite_invalid' && r.reason === 'invite_used' && d.log.length === 0);
  d = deps(); r = await L.lineSignIn({ idToken: TOKEN, inviteCode: 'ABC' }, d);
  ok('malformed code → invite_invalid without a database read', r.status === 'invite_invalid' && d.log.length === 0);
  // M3 (2026-12-01): a removed person no longer gets a token on their own, but a
  // NEW invite (checked server-side, issuer still active) brings them back.
  d = deps({ getUser: async () => ({ organizationId: 'org_a', role: 'inspector', revoked: true }) }); r = await L.lineSignIn({ idToken: TOKEN }, d);
  ok('revoked user without a code → no token, asked for a new code (reason revoked)', r.status === 'needs_invite' && r.reason === 'revoked' && d.log.length === 0);
  d = deps({ getUser: async () => ({ organizationId: '', revoked: true }) }); r = await L.lineSignIn({ idToken: TOKEN, inviteCode: 'AB2CDE3F' }, d);
  ok('revoked user with a fresh valid code → redeem, provision, token', r.status === 'ok' && d.log.join() === 'redeem:line:' + SUB + ',provision:line:' + SUB + ':inspector:ช่างเอ,token:line:' + SUB, d.log.join());
  d = deps({ verify: async () => ({ ok: false, code: 'unauthenticated', reason: 'expired' }) }); r = await L.lineSignIn({ idToken: TOKEN }, d);
  ok('bad LINE token → error, nothing else runs', r.status === 'error' && r.reason === 'expired' && d.log.length === 0);
  d = deps({ getUser: async () => ({ pendingApproval: true }) }); r = await L.lineSignIn({ idToken: TOKEN }, d);
  ok('pending user without org → needs_invite', r.status === 'needs_invite');

  // ── production wiring ──
  const IDX = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');
  const RULES = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
  ok('callable uses the real LINE verify with the configured channel id',
    /exports\.cloudFn_lineSignIn = onCall/.test(IDX) && /verifyLineIdToken\(\{ idToken, channelId: LINE_LOGIN_CHANNEL_ID\.value\(\), fetch: fetch \}\)/.test(IDX));
  ok('invite redemption is one transaction that marks the code used', /redeemInvite: \(hash, uid, now\) => db\.runTransaction\([\s\S]*?checkInvite\(inv, now, uid\)[\s\S]*?tx\.update\(ref, \{ usedBy: uid/.test(IDX));
  ok('provision goes through resolveManagedAccess (no non-developer in org_builtflow, lifetime only from a developer invite)',
    /provision: async[\s\S]*?resolveManagedAccess\(\{[\s\S]*?isPlatformAdmin: inv\.createdByDeveloper === true/.test(IDX) && /assertTenantExists\(access\.organizationId\)/.test(IDX));
  ok('invite creation checks the caller and stores only the hash', /exports\.cloudFn_createLineInvite = onCall[\s\S]*?assertActiveAuth\(request\)[\s\S]*?planInvite\(token,[\s\S]*?doc\(lineAuth\.hashInviteCode\(code\)\)[\s\S]*?ref\.create\(/.test(IDX));
  ok('clients cannot read or write lineInvites (no rule = catch-all deny)', !/lineInvites/.test(RULES) && /match \/\{document=\*\*\} \{\s*allow read, write: if false;/.test(RULES));

  // ── client wiring (browser flow itself is checked with Playwright + fake LIFF/LINE) ──
  const CFG = fs.readFileSync(path.join(__dirname, '..', 'src/config/firebase.js'), 'utf8');
  const LIFF = fs.readFileSync(path.join(__dirname, '..', 'src/auth/line-liff.js'), 'utf8');
  ok('LINE sign-in is off until a LIFF id is set', /window\.PICHANG_LIFF_ID = window\.PICHANG_LIFF_ID \|\| "";/.test(CFG) && /if \(!liffId \|\| !inLine\(\) \|\| !window\.firebase/.test(LIFF));
  ok('client sends only the ID token (+ invite code) to the server, never the profile',
    /call\(\{ idToken: liff\.getIDToken\(\), inviteCode: inviteCode \}\)/.test(LIFF) && !/getProfile\(|getDecodedIDToken\(/.test(LIFF));
  ok('client signs in with the server\'s custom token', /signInWithCustomToken\(res\.token\)/.test(LIFF));
  ['index.html', 'inspect.html'].forEach(pg => {
    const s = fs.readFileSync(path.join(__dirname, '..', pg), 'utf8');
    ok(pg + ' loads line-liff.js after the firebase config', s.indexOf('src/auth/line-liff.js') > s.indexOf('src/config/firebase.js') && s.indexOf('src/config/firebase.js') > 0);
  });

  console.log(`\n=== functions-line-signin: ${pass} passed, ${fails.length} failed ===`);
  if (fails.length) process.exit(1);
})();
