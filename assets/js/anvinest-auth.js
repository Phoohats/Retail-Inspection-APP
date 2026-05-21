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
    } catch (e) {
      console.warn('getIdTokenResult:', e && e.message);
      window.__anvAuth.user = user;
    }
    updateButton();
  });

  // ── Boot ──────────────────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectButton);
  } else {
    injectButton();
  }
})();
