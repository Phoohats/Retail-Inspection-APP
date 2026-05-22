/* ============================================================
   Anvinest Auth — Phase 2.5 (2026-05-22)

   Minimum-viable Google sign-in for the org-isolation rollout.
   Injects a Sign In / Sign Out button into every page's header,
   listens to auth state changes, and caches { uid, email, role,
   organizationId } so currentRole() / currentOrgId() return real
   claims instead of the 'admin' / '' fallback.

   Backwards-compat: if Firebase auth is unavailable (offline /
   public-link mode), the cached values stay empty and the legacy
   fallbacks kick in — Phase 1 + Phase 2 features continue to work
   for now. Once firestore.rules deploys, anonymous users become
   read-only.
============================================================ */
(function () {
  'use strict';
  if (typeof firebase === 'undefined' || !firebase.auth) return;

  const auth = firebase.auth();

  // Shared cache — read by inspect.html/manager.html currentRole()
  // helpers. Updated on every auth state change.
  window.__anvAuth = {
    user: null,
    email: '',
    organizationId: '',
    role: ''
  };

  // ── UI injection ──────────────────────────────────────────
  function injectButton() {
    const right = document.querySelector('.header-right');
    if (!right || document.getElementById('anvAuthBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'anvAuthBtn';
    btn.type = 'button';
    btn.className = 'btn btn-white btn-sm';
    btn.style.marginLeft = '6px';
    btn.textContent = '🔑 Sign In';
    btn.onclick = handleClick;
    right.appendChild(btn);
  }

  function updateButton() {
    const btn = document.getElementById('anvAuthBtn');
    if (!btn) return;
    const u = window.__anvAuth;
    if (u.user) {
      btn.textContent = '👤 ' + (u.email || u.user.uid).split('@')[0]
        + (u.role ? ' (' + u.role + ')' : '');
      btn.title = 'Sign out: ' + (u.email || u.user.uid);
    } else {
      btn.textContent = '🔑 Sign In';
      btn.title = 'Sign in with Google to enable role-gated actions';
    }
  }

  // ── In-app WebView detection ──────────────────────────────
  // LINE / Facebook / Instagram / TikTok in-app browsers don't preserve
  // sessionStorage across the Google OAuth redirect → both popup and
  // redirect flows die with "missing initial state". Best UX is to
  // refuse the flow up front and tell the user to open in Safari/Chrome.
  function _isHostileWebView() {
    const ua = (navigator.userAgent || '').toLowerCase();
    return /\bline\//.test(ua)        // iOS + Android LINE
        || /\bfban|fbav\b/.test(ua)   // Facebook
        || /instagram/.test(ua)
        || /tiktok|musical_ly/.test(ua)
        || /micromessenger/.test(ua); // WeChat
  }

  function _showOpenInBrowserHelp() {
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const url = location.href;
    const html = ''
      + '<div style="font-size:18px;font-weight:800;margin-bottom:10px">'
      +   'เปิดในเบราว์เซอร์เพื่อเข้าใช้งาน</div>'
      + '<div style="font-size:13px;line-height:1.7;margin-bottom:16px">'
      +   'แอป LINE/Facebook/Instagram บล็อก Google sign-in<br>'
      +   'กรุณาเปิดลิงก์นี้ใน <b>' + (isIOS ? 'Safari' : 'Chrome') + '</b> เพื่อเข้าใช้งาน:'
      + '</div>'
      + '<div style="background:#f1f5f9;padding:10px;border-radius:8px;font-size:11px;'
      +   'word-break:break-all;margin-bottom:14px;font-family:monospace;color:#0f4e49">'
      +   url
      + '</div>'
      + '<button onclick="navigator.clipboard&&navigator.clipboard.writeText('
      +   "'" + url.replace(/'/g, "\\'") + "'"
      +   ').then(()=>this.textContent=\'คัดลอกแล้ว ✓\')" '
      +   'style="padding:10px 18px;background:#0F4E49;color:#fff;border:0;'
      +   'border-radius:8px;font-weight:700;cursor:pointer;width:100%">'
      +   '📋 คัดลอกลิงก์</button>'
      + (isIOS
        ? '<div style="margin-top:14px;font-size:11px;color:#64748b;line-height:1.6">'
          + 'iOS: กดปุ่ม "..." ที่มุมขวาบน → "เปิดใน Safari"</div>'
        : '<div style="margin-top:14px;font-size:11px;color:#64748b;line-height:1.6">'
          + 'Android: กดปุ่ม "⋮" → "เปิดใน Chrome / เบราว์เซอร์"</div>');
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,78,73,0.92);z-index:10000;'
      + 'display:flex;align-items:center;justify-content:center;padding:24px';
    modal.innerHTML = '<div style="background:#fff;border-radius:14px;padding:24px;max-width:380px;'
      + 'box-shadow:0 20px 50px rgba(0,0,0,.3);color:#1f2937">'
      + html
      + '<div style="text-align:right;margin-top:12px">'
      + '<button onclick="this.closest(\'div[style*=fixed]\').remove()" '
      + 'style="background:none;border:0;color:#64748b;font-size:12px;cursor:pointer">ปิด</button>'
      + '</div></div>';
    document.body.appendChild(modal);
  }

  // ── Click handler ─────────────────────────────────────────
  async function handleClick() {
    if (window.__anvAuth.user) {
      // Already signed in → confirm sign out
      if (!confirm('ออกจากระบบ ' + window.__anvAuth.email + '?')) return;
      try { await auth.signOut(); }
      catch (e) { console.warn('signOut:', e && e.message); }
      return;
    }
    // 2026-05-22 — Refuse to attempt Google sign-in inside LINE / FB /
    // Instagram in-app WebViews. They strip sessionStorage between the
    // OAuth redirect, producing the cryptic "Unable to process request
    // due to missing initial state" error. Tell the user to open in a
    // real browser instead.
    if (_isHostileWebView()) {
      _showOpenInBrowserHelp();
      return;
    }
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await auth.signInWithPopup(provider);
      // onAuthStateChanged below picks up the rest
    } catch (e) {
      console.warn('signIn:', e && e.message);
      if (e && e.code === 'auth/popup-blocked') {
        alert('Popup ถูกบล็อก — โปรดอนุญาต popup สำหรับเว็บนี้ แล้วลองใหม่');
      } else if (e && e.code === 'auth/popup-closed-by-user') {
        // user cancelled — no-op
      } else if (e && /missing initial state|sessionStorage/i.test(e.message || '')) {
        _showOpenInBrowserHelp();
      } else {
        alert('Sign-in failed: ' + (e && e.message || 'unknown'));
      }
    }
  }

  // ── Auth state listener ───────────────────────────────────
  auth.onAuthStateChanged(async function (user) {
    if (!user) {
      window.__anvAuth = { user: null, email: '', organizationId: '', role: '' };
      try { localStorage.removeItem('inspect_current_org_id'); } catch (_) {}
      hideWaitingBanner();
      updateButton();
      return;
    }
    try {
      // Force refresh so the latest custom claims show up
      const token = await user.getIdTokenResult(true);
      const claims = token.claims || {};
      window.__anvAuth = {
        user: user,
        email: user.email || '',
        organizationId: claims.organizationId || '',
        role: claims.role || ''
      };
      // Cache org id for firestore.js `_currentOrgId()` synchronous reads
      if (claims.organizationId) {
        try { localStorage.setItem('inspect_current_org_id', claims.organizationId); } catch (_) {}
      }
      // First-time sign-in without claims → call requestAccess so the
      // admin sees a pending request in manager.html. Show waiting
      // banner. Hide normal app UI to avoid permission-error spam.
      if (!claims.organizationId || !claims.role) {
        await triggerRequestAccess(user);
        showWaitingBanner(user);
      } else {
        // Phase 2.5+ — expiresAt check. claims.expiresAt = 0 or
        // missing means lifetime; non-zero past timestamp = expired.
        const exp = Number(claims.expiresAt || 0);
        if (exp > 0 && Date.now() > exp) {
          showWaitingBanner(user, true /* expired */);
        } else {
          hideWaitingBanner();
        }
      }
      // Tell page-specific code that auth + claims are now ready so it
      // can re-render UI that depends on currentRole() / currentOrgId().
      try {
        window.dispatchEvent(new CustomEvent('anv:auth-changed', {
          detail: { claims, user }
        }));
      } catch (_) { /* CustomEvent not supported on IE11 — skip */ }
    } catch (e) {
      console.warn('getIdTokenResult:', e && e.message);
      window.__anvAuth.user = user;
    }
    updateButton();
  });

  // ── Request-access call (fire-and-forget) ─────────────────
  async function triggerRequestAccess(user) {
    try {
      if (typeof firebase.functions !== 'function') return;
      const fn = firebase.functions().httpsCallable('cloudFn_requestAccess');
      await fn({ email: user.email || '', displayName: user.displayName || '' });
    } catch (e) {
      console.warn('requestAccess:', e && e.message);
      // Non-fatal — admin can still see the user in Auth + Console
    }
  }

  // ── Waiting banner ────────────────────────────────────────
  // Shows when user is signed in but has no claims. Hides normal
  // app UI so the user sees a polite "waiting" state instead of
  // "Missing or insufficient permissions" toasts from every read.
  function showWaitingBanner(user, expired) {
    let banner = document.getElementById('anvWaitingBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'anvWaitingBanner';
      banner.style.cssText = [
        'position:fixed', 'inset:0',
        'background:rgba(15,78,73,0.96)',
        'z-index:9998',
        'display:flex', 'flex-direction:column',
        'align-items:center', 'justify-content:center',
        'padding:32px', 'text-align:center', 'color:#fff'
      ].join(';');
      banner.innerHTML = ''
        + '<div style="font-size:48px;margin-bottom:18px" id="anvWaitingIcon">✋</div>'
        + '<div style="font-size:22px;font-weight:800;margin-bottom:10px" id="anvWaitingTitle">รออนุมัติจาก admin</div>'
        + '<div id="anvWaitingEmail" style="font-size:14px;opacity:.85;margin-bottom:22px"></div>'
        + '<div style="font-size:13px;line-height:1.6;max-width:480px;opacity:.85" id="anvWaitingBody">'
        + 'ระบบส่งคำขอเข้าใช้งานไปยัง admin แล้ว ปกติใช้เวลาไม่เกิน 24 ชม.<br>'
        + 'หลัง admin อนุมัติ — กดออกจากระบบแล้วเข้าใหม่อีกครั้งเพื่อโหลดสิทธิ์'
        + '</div>'
        + '<button id="anvWaitingSignOut" style="margin-top:24px;padding:10px 24px;'
        + 'background:#fff;color:#0F4E49;border:0;border-radius:8px;'
        + 'font-weight:700;cursor:pointer">ออกจากระบบ</button>';
      document.body.appendChild(banner);
      document.getElementById('anvWaitingSignOut').onclick = function () {
        auth.signOut();
      };
    }
    document.getElementById('anvWaitingEmail').textContent
      = 'อีเมล: ' + (user.email || user.uid);
    if (expired) {
      document.getElementById('anvWaitingIcon').textContent  = '⏰';
      document.getElementById('anvWaitingTitle').textContent = 'สิทธิ์การใช้งานหมดอายุแล้ว';
      document.getElementById('anvWaitingBody').innerHTML    =
        'กรุณาติดต่อ admin เพื่อต่ออายุการใช้งาน<br>'
        + 'หลังจาก admin ต่ออายุ — กดออกจากระบบแล้วเข้าใหม่';
    } else {
      document.getElementById('anvWaitingIcon').textContent  = '✋';
      document.getElementById('anvWaitingTitle').textContent = 'รออนุมัติจาก admin';
      document.getElementById('anvWaitingBody').innerHTML    =
        'ระบบส่งคำขอเข้าใช้งานไปยัง admin แล้ว ปกติใช้เวลาไม่เกิน 24 ชม.<br>'
        + 'หลัง admin อนุมัติ — กดออกจากระบบแล้วเข้าใหม่อีกครั้งเพื่อโหลดสิทธิ์';
    }
    banner.style.display = 'flex';
  }
  function hideWaitingBanner() {
    const banner = document.getElementById('anvWaitingBanner');
    if (banner) banner.style.display = 'none';
  }

  // ── Boot ──────────────────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectButton);
  } else {
    injectButton();
  }
})();
