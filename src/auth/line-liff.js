// line-liff.js — sign in from inside LINE (plan 2.1 D2, 2026-11-17).
//
// Does NOTHING unless both are true:
//   • window.PICHANG_LIFF_ID is set (src/config/firebase.js, empty until the
//     owner creates the LIFF app in LINE Developers), and
//   • the page is open inside LINE (LINE in-app browser or a LIFF URL).
// Then: load the LIFF SDK → liff.init → liff.getIDToken() → cloudFn_lineSignIn
// → firebase.auth().signInWithCustomToken(). The ID token goes to the server,
// never the decoded profile (LINE docs: "Don't send user info to server").
// A new person is asked once for the invite code their admin gave them.
(function () {
  'use strict';
  var SDK = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
  var MSG = {
    invite_not_found: 'ไม่พบรหัสเชิญนี้ ลองพิมพ์ใหม่อีกครั้ง',
    invite_used: 'รหัสนี้ถูกใช้ไปแล้ว ขอรหัสใหม่จากหัวหน้า',
    invite_expired: 'รหัสนี้หมดอายุแล้ว ขอรหัสใหม่จากหัวหน้า',
    invite_revoked: 'รหัสนี้ถูกยกเลิกแล้ว ขอรหัสใหม่จากหัวหน้า',
    invite_invalid: 'รหัสนี้ใช้ไม่ได้ ขอรหัสใหม่จากหัวหน้า',
    blocked: 'บัญชีนี้ถูกปิดการใช้งาน ติดต่อหัวหน้า'
  };

  function inLine() {
    var ua = navigator.userAgent || '';
    return /\bLine\//i.test(ua) || /[?&]liff\.state=/.test(location.search) || /liff\.line\.me/.test(document.referrer || '');
  }
  function loadSdk() {
    if (window.liff) return Promise.resolve(window.liff);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = SDK; s.async = true;
      s.onload = function () { res(window.liff); };
      s.onerror = function () { rej(new Error('liff_sdk')); };
      document.head.appendChild(s);
    });
  }

  // Small bottom sheet asking for the invite code (text only, 16px input: no iPhone zoom).
  function askInvite(message) {
    return new Promise(function (resolve) {
      var old = document.getElementById('lineInviteSheet'); if (old) old.remove();
      var wrap = document.createElement('div');
      wrap.id = 'lineInviteSheet';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;font-family:Sarabun,system-ui,sans-serif';
      var box = document.createElement('div');
      box.style.cssText = 'background:#fff;color:#13201e;width:100%;max-width:480px;border-radius:16px 16px 0 0;padding:20px 16px calc(20px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:10px';
      var h = document.createElement('h3'); h.textContent = 'ใส่รหัสเชิญ'; h.style.cssText = 'margin:0;font-size:20px;font-weight:600';
      var p = document.createElement('p'); p.textContent = message || 'ครั้งแรกที่ใช้ ขอรหัส 8 ตัวจากหัวหน้าหรือแอดมินของบริษัท (ใช้ครั้งเดียว)'; p.style.cssText = 'margin:0;font-size:15px;color:#46535f';
      var input = document.createElement('input');
      input.type = 'text'; input.autocomplete = 'one-time-code'; input.autocapitalize = 'characters'; input.placeholder = 'เช่น AB2C-DE3F';
      input.style.cssText = 'font-size:20px;letter-spacing:.08em;padding:12px;border:1px solid #94a3b8;border-radius:12px;min-height:52px;text-transform:uppercase';
      var btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'เข้าใช้งาน';
      btn.style.cssText = 'min-height:52px;border:0;border-radius:12px;background:#176A61;color:#fff;font-size:17px;font-weight:600';
      btn.onclick = function () { var v = input.value.trim(); if (!v) { input.focus(); return; } wrap.remove(); resolve(v); };
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') btn.onclick(); });
      box.appendChild(h); box.appendChild(p); box.appendChild(input); box.appendChild(btn);
      wrap.appendChild(box); document.body.appendChild(wrap);
      setTimeout(function () { try { input.focus(); } catch (_) {} }, 50);
    });
  }

  async function run() {
    var liffId = window.PICHANG_LIFF_ID;
    if (!liffId || !inLine() || !window.firebase || !firebase.auth) return;
    var current = firebase.auth().currentUser;
    if (current && String(current.uid).indexOf('line:') === 0) return; // already signed in via LINE
    var liff = await loadSdk();
    await liff.init({ liffId: liffId });
    if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
    var idToken = liff.getIDToken();
    if (!idToken) return;
    var call = firebase.functions().httpsCallable('cloudFn_lineSignIn');
    var inviteCode = '';
    for (var attempt = 0; attempt < 4; attempt++) {
      var res = (await call({ idToken: idToken, inviteCode: inviteCode })).data || {};
      if (res.status === 'ok' && res.token) { await firebase.auth().signInWithCustomToken(res.token); return; }
      if (res.status === 'blocked') { await askInvite(MSG.blocked); return; }
      if (res.status === 'needs_invite') { inviteCode = await askInvite(); continue; }
      if (res.status === 'invite_invalid') { inviteCode = await askInvite(MSG[res.reason] || MSG.invite_invalid); continue; }
      return;
    }
  }

  window.PichangLineSignIn = { run: run, _inLine: inLine };
  function start() { run().catch(function (e) { try { console.warn('LINE sign-in:', e && (e.message || e)); } catch (_) {} }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
