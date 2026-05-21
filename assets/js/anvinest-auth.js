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

  // ── Click handler ─────────────────────────────────────────
  async function handleClick() {
    if (window.__anvAuth.user) {
      // Already signed in → confirm sign out
      if (!confirm('ออกจากระบบ ' + window.__anvAuth.email + '?')) return;
      try { await auth.signOut(); }
      catch (e) { console.warn('signOut:', e && e.message); }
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
