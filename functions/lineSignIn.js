// ============================================================
//  lineSignIn — sign in from LINE (LIFF) into the existing Firebase users.
//  Plan 2.1 D2 (14 Nov 2026). Pure logic; every outside call is injected
//  (fetch, Firestore, Auth) so all paths are unit-tested
//  (tests/functions-line-signin-checks.js).
//
//  Flow:
//   1. The LIFF page sends liff.getIDToken() (never the decoded profile —
//      LINE docs: "Don't send user info to server").
//   2. verifyLineIdToken() asks LINE: POST https://api.line.me/oauth2/v2.1/verify
//      with id_token + client_id (OUR LINE Login channel id). A token issued
//      for another channel fails ("Invalid IdToken Audience"). We re-check
//      aud / iss / exp / sub on the answer as defence in depth.
//   3. The Firebase uid is "line:" + LINE user id. A known, active user gets a
//      custom token. A new user needs a one-time invite code (server-checked,
//      expires, single use) that says which company and role.
//   4. Developer access never comes from LINE: invites cannot carry the
//      developer role or the platform org (org_builtflow = platform admin).
// ============================================================
'use strict';

const crypto = require('crypto');

const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';
const LINE_ISS = 'https://access.line.me';
const INVITE_ROLES_BY_CALLER = Object.freeze({
  developer: ['admin', 'manager', 'inspector', 'contractor', 'viewer'],
  admin: ['manager', 'inspector', 'contractor', 'viewer'],
  manager: ['inspector', 'contractor', 'viewer']
});
// No 0/O/1/I/L: codes are read aloud and typed on phones.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function _err(code, reason) { return { ok: false, code: code, reason: reason }; }

// → { ok:true, sub, name, picture } | { ok:false, code, reason }
async function verifyLineIdToken(opts) {
  const idToken = opts && opts.idToken;
  const channelId = String((opts && opts.channelId) || '');
  const fetchImpl = opts && opts.fetch;
  const now = typeof (opts && opts.now) === 'number' ? opts.now : Date.now();
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 4096) return _err('invalid-argument', 'no_id_token');
  if (!/^\d{6,20}$/.test(channelId)) return _err('failed-precondition', 'channel_not_configured');
  let res, body;
  try {
    res = await fetchImpl(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }).toString()
    });
    body = await res.json().catch(function () { return {}; });
  } catch (e) {
    return _err('unavailable', 'line_unreachable');
  }
  if (!res || !res.ok) return _err('unauthenticated', (body && body.error_description) || 'verify_failed');
  if (String(body.aud) !== channelId) return _err('unauthenticated', 'wrong_audience');
  if (body.iss !== LINE_ISS) return _err('unauthenticated', 'wrong_issuer');
  if (!(Number(body.exp) * 1000 > now)) return _err('unauthenticated', 'expired');
  if (typeof body.sub !== 'string' || !/^U[0-9a-f]{32}$/.test(body.sub)) return _err('unauthenticated', 'bad_subject');
  return { ok: true, sub: body.sub, name: typeof body.name === 'string' ? body.name.slice(0, 80) : '', picture: typeof body.picture === 'string' ? body.picture : '' };
}

function lineUid(sub) { return 'line:' + sub; }

function normalizeInviteCode(code) {
  return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}
function hashInviteCode(code) {
  return crypto.createHash('sha256').update('pichang-invite:' + normalizeInviteCode(code)).digest('hex');
}
function newInviteCode(randomInt) {
  const ri = randomInt || crypto.randomInt;
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[ri(CODE_ALPHABET.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}

// Is this stored invite usable right now by uid?  → { ok:true } | { ok:false, reason }
// M4 (2026-12-01): redeeming reserves the code for that LINE user (usedBy = uid)
// before the account is set up. If setup then fails, the SAME person can try
// again with the same code; anyone else still gets invite_used.
function checkInvite(inv, now, uid) {
  if (!inv) return { ok: false, reason: 'invite_not_found' };
  // done = the account was set up with it (written in the same batch as the
  // user doc), so even its own user cannot replay it, e.g. after being removed.
  // reserved = set by the M4 code; invites redeemed before it (no flag) stay used.
  if (inv.done || (inv.usedBy && !(uid && inv.usedBy === uid && inv.reserved === true))) return { ok: false, reason: 'invite_used' };
  if (inv.revoked) return { ok: false, reason: 'invite_revoked' };
  if (!(Number(inv.expiresAt) > now)) return { ok: false, reason: 'invite_expired' };
  if (inv.role === 'developer' || !inv.organizationId) return { ok: false, reason: 'invite_invalid' };
  return { ok: true };
}

// Who may create which invite.  caller: decoded token { role, organizationId, developer }
// → { ok:true, organizationId, role } | { ok:false, code, reason }
function planInvite(caller, request, opts) {
  const canonicalize = (opts && opts.canonicalize) || function (x) { return x; };
  const platformOrg = (opts && opts.platformOrg) || 'org_builtflow';
  const isDev = !!(caller && (caller.developer === true || caller.role === 'developer'));
  const callerRole = isDev ? 'developer' : String((caller && caller.role) || '');
  const allowed = INVITE_ROLES_BY_CALLER[callerRole];
  if (!allowed) return _err('permission-denied', 'role_cannot_invite');
  const role = String((request && request.role) || '').trim().toLowerCase();
  if (allowed.indexOf(role) === -1) return _err('permission-denied', 'role_not_allowed');
  const callerOrg = canonicalize((caller && caller.organizationId) || '');
  const org = canonicalize((isDev && request && request.organizationId) ? request.organizationId : callerOrg);
  if (!org) return _err('invalid-argument', 'no_org');
  if (org === platformOrg) return _err('permission-denied', 'platform_org');
  if (!isDev && org !== callerOrg) return _err('permission-denied', 'other_org');
  return { ok: true, organizationId: org, role: role };
}

// M2 (2026-12-01): is the person who issued this invite STILL allowed to issue it?
// issuer: { claims, revoked } read fresh at redemption (claims = their current
// Firebase custom claims; revoke clears them). Same rules as planInvite, plus:
// not revoked, access not expired, and a developer invite (lifetime access)
// needs an issuer who is still a developer.
// opts: { canonicalize, platformOrg, isPlatformAdmin(claims) }
function checkIssuer(issuer, inv, now, opts) {
  const no = { ok: false, reason: 'invite_revoked' };
  if (!issuer || issuer.revoked || !inv) return no;
  const c = issuer.claims || {};
  const exp = Number(c.expiresAt || 0);
  if (Number.isFinite(exp) && exp > 0 && now >= exp) return no;
  const isDev = (opts && opts.isPlatformAdmin) ? !!opts.isPlatformAdmin(c) : (c.developer === true || c.role === 'developer');
  if (inv.createdByDeveloper === true && !isDev) return no;
  const caller = isDev ? { developer: true, role: 'developer', organizationId: c.organizationId } : c;
  const plan = planInvite(caller, { role: inv.role, organizationId: inv.organizationId }, opts);
  const canonicalize = (opts && opts.canonicalize) || function (x) { return x; };
  if (!plan.ok || plan.organizationId !== canonicalize(inv.organizationId)) return no;
  return { ok: true };
}

// The sign-in decision. deps: { verify(idToken), getUser(uid), redeemInvite(hash, uid, now),
//   provision(uid, invite, profile, inviteHash), createCustomToken(uid) }
// → { status:'ok', token, isNew } | { status:'needs_invite', reason? } | { status:'invite_invalid', reason }
//   | { status:'error', code, reason }
async function lineSignIn(input, deps) {
  const now = typeof deps.now === 'number' ? deps.now : Date.now();
  const v = await deps.verify(input && input.idToken);
  if (!v || !v.ok) return { status: 'error', code: (v && v.code) || 'unauthenticated', reason: (v && v.reason) || 'verify_failed' };
  const uid = lineUid(v.sub);
  const user = await deps.getUser(uid);
  const revoked = !!(user && user.revoked);
  if (!revoked && user && user.organizationId && !user.pendingApproval) {
    return { status: 'ok', token: await deps.createCustomToken(uid), isNew: false };
  }
  // M3 (2026-12-01): a removed person comes back only with a NEW invite from an
  // active admin; provision() then clears the revoked flag.
  const code = normalizeInviteCode(input && input.inviteCode);
  if (!code) return revoked ? { status: 'needs_invite', reason: 'revoked' } : { status: 'needs_invite' };
  if (code.length !== 8) return { status: 'invite_invalid', reason: 'invite_not_found' };
  const hash = hashInviteCode(code);
  let r;
  try { r = await deps.redeemInvite(hash, uid, now); }
  catch (e) { return { status: 'error', code: 'unavailable', reason: 'redeem_failed' }; }
  if (!r || !r.ok) return { status: 'invite_invalid', reason: (r && r.reason) || 'invite_not_found' };
  try {
    // provision must write the user doc AND mark the invite done in one batch.
    await deps.provision(uid, r.invite, { name: v.name, picture: v.picture, lineSub: v.sub }, hash);
  } catch (e) {
    // The code stays reserved for this uid (checkInvite), so a retry works.
    return { status: 'error', code: 'unavailable', reason: 'provision_failed' };
  }
  return { status: 'ok', token: await deps.createCustomToken(uid), isNew: true };
}

module.exports = {
  VERIFY_URL: VERIFY_URL,
  verifyLineIdToken: verifyLineIdToken,
  lineUid: lineUid,
  normalizeInviteCode: normalizeInviteCode,
  hashInviteCode: hashInviteCode,
  newInviteCode: newInviteCode,
  checkInvite: checkInvite,
  checkIssuer: checkIssuer,
  planInvite: planInvite,
  lineSignIn: lineSignIn
};
