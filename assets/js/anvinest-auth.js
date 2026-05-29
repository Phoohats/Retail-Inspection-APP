/* ============================================================
   Anvinest Auth — Phase C (2026-05-22)

   Two-provider sign-in: Google (existing) + Email/Password (new).
   Header button now opens a modal with both options. Signed-in
   users see a profile chip and tap to sign out.

   Email flow:
     1. User picks "สมัครสมาชิก" tab and submits email + password.
     2. firebase.auth().createUserWithEmailAndPassword()
     3. user.sendEmailVerification()  ← Firebase sends the email
     4. UI shows "เช็คอีเมล" panel.
     5. User clicks link in email → returns to the app, verified.
     6. onAuthStateChanged picks them up, calls cloudFn_requestAccess.
     7. Waiting-banner shows until admin approves in manager.html.

   Reset flow:
     1. User taps "ลืมรหัสผ่าน?" link, types email.
     2. firebase.auth().sendPasswordResetEmail(email)
     3. Firebase sends a reset link; user follows it.

   Google flow (unchanged behavior, just moved into modal):
     signInWithPopup(new GoogleAuthProvider()) + the same in-app-
     WebView refusal that landed in Phase 2.5.

   Backwards-compat: window.__anvAuth API + the waiting-banner +
   cloudFn_requestAccess call are unchanged.
============================================================ */
(function () {
  'use strict';
  if (typeof firebase === 'undefined' || !firebase.auth) return;

  const auth = firebase.auth();
  const TENANT_ORG_ALIASES = {
    org_anvinest_001: 'org_anvinest'
  };

  function _canonicalOrgId(orgId) {
    const clean = String(orgId || '').trim();
    return TENANT_ORG_ALIASES[clean.toLowerCase()] || clean;
  }

  window.__anvAuth = {
    user: null,
    email: '',
    organizationId: '',
    role: '',
    developer: false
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
      btn.title = 'เข้าสู่ระบบเพื่อใช้งาน';
    }
  }

  // ── In-app WebView detection (Phase 2.5) ──────────────────
  function _isHostileWebView() {
    const ua = (navigator.userAgent || '').toLowerCase();
    return /\bline\//.test(ua)
        || /\bfban|fbav\b/.test(ua)
        || /instagram/.test(ua)
        || /tiktok|musical_ly/.test(ua)
        || /micromessenger/.test(ua);
  }

  // ── Auth modal ────────────────────────────────────────────
  // Single modal, three tabs/panels: signin / signup / reset.
  function ensureModal() {
    let modal = document.getElementById('anvAuthModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'anvAuthModal';
    modal.className = 'anv-auth-overlay';
    modal.innerHTML = ''
      + '<div class="anv-auth-box" role="dialog" aria-modal="true">'
      +   '<button class="anv-auth-close" type="button" aria-label="ปิด">✕</button>'
      +   '<div class="anv-auth-brand">'
      +     '<div class="anv-auth-eyebrow">RETAIL · INSPECTION</div>'
      +     '<div class="anv-auth-title" id="anvAuthTitle">เข้าสู่ระบบ</div>'
      +   '</div>'

      // ─── Sign-in panel ───
      +   '<div class="anv-auth-panel" data-panel="signin">'
      +     '<button class="anv-auth-google" type="button" id="anvAuthGoogle">'
      +       '<svg class="g-logo" width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
      +         '<path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z"/>'
      +         '<path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.859-3.048.859-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"/>'
      +         '<path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"/>'
      +         '<path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"/>'
      +       '</svg>'
      +       'Sign in with Google'
      +     '</button>'
      +     '<div class="anv-auth-sep"><span>หรือ</span></div>'
      +     '<form id="anvAuthSigninForm" autocomplete="on">'
      +       '<label class="anv-auth-label">อีเมล'
      +         '<input type="email" name="email" required autocomplete="email" />'
      +       '</label>'
      +       '<label class="anv-auth-label">รหัสผ่าน'
      +         '<input type="password" name="password" required autocomplete="current-password" minlength="8" />'
      +       '</label>'
      +       '<div class="anv-auth-msg" id="anvAuthSigninMsg"></div>'
      +       '<button type="submit" class="anv-auth-submit">เข้าสู่ระบบ</button>'
      +     '</form>'
      +     '<div class="anv-auth-links">'
      +       '<a href="#" data-go="signup">ยังไม่มีบัญชี? สมัครสมาชิก</a>'
      +       '<a href="#" data-go="reset">ลืมรหัสผ่าน?</a>'
      +     '</div>'
      +   '</div>'

      // ─── Sign-up panel ───
      +   '<div class="anv-auth-panel" data-panel="signup" hidden>'
      +     '<form id="anvAuthSignupForm" autocomplete="on">'
      +       '<label class="anv-auth-label">อีเมล'
      +         '<input type="email" name="email" required autocomplete="email" />'
      +       '</label>'
      +       '<label class="anv-auth-label">รหัสผ่าน (อย่างน้อย 8 ตัว)'
      +         '<input type="password" name="password" required autocomplete="new-password" minlength="8" />'
      +       '</label>'
      +       '<label class="anv-auth-label">ยืนยันรหัสผ่าน'
      +         '<input type="password" name="confirm" required autocomplete="new-password" minlength="8" />'
      +       '</label>'
      +       '<div class="anv-auth-msg" id="anvAuthSignupMsg"></div>'
      +       '<button type="submit" class="anv-auth-submit">สมัครสมาชิก</button>'
      +     '</form>'
      +     '<div class="anv-auth-links">'
      +       '<a href="#" data-go="signin">มีบัญชีแล้ว? เข้าสู่ระบบ</a>'
      +     '</div>'
      +   '</div>'

      // ─── Reset panel ───
      +   '<div class="anv-auth-panel" data-panel="reset" hidden>'
      +     '<p class="anv-auth-hint">กรอกอีเมลที่ใช้สมัคร — เราจะส่งลิงก์รีเซ็ตรหัสผ่านไปให้</p>'
      +     '<form id="anvAuthResetForm">'
      +       '<label class="anv-auth-label">อีเมล'
      +         '<input type="email" name="email" required autocomplete="email" />'
      +       '</label>'
      +       '<div class="anv-auth-msg" id="anvAuthResetMsg"></div>'
      +       '<button type="submit" class="anv-auth-submit">ส่งลิงก์รีเซ็ต</button>'
      +     '</form>'
      +     '<div class="anv-auth-links">'
      +       '<a href="#" data-go="signin">← กลับเข้าสู่ระบบ</a>'
      +     '</div>'
      +   '</div>'

      // ─── Verify-sent panel ───
      +   '<div class="anv-auth-panel anv-auth-confirm" data-panel="verify-sent" hidden>'
      +     '<div class="anv-auth-confirm-icon">📧</div>'
      +     '<div class="anv-auth-confirm-title">เช็คอีเมลของคุณ</div>'
      +     '<p class="anv-auth-confirm-body">'
      +       'เราส่งลิงก์ยืนยันอีเมลไปที่ <b id="anvAuthVerifyTarget">…</b><br>'
      +       'คลิกลิงก์ในอีเมลแล้วกลับมาเข้าสู่ระบบอีกครั้ง'
      +     '</p>'
      +     '<button type="button" class="anv-auth-submit" id="anvAuthResendBtn">ส่งใหม่</button>'
      +     '<div class="anv-auth-links">'
      +       '<a href="#" data-go="signin">← กลับเข้าสู่ระบบ</a>'
      +     '</div>'
      +   '</div>'

      // ─── Reset-sent panel ───
      +   '<div class="anv-auth-panel anv-auth-confirm" data-panel="reset-sent" hidden>'
      +     '<div class="anv-auth-confirm-icon">✉️</div>'
      +     '<div class="anv-auth-confirm-title">ส่งลิงก์รีเซ็ตแล้ว</div>'
      +     '<p class="anv-auth-confirm-body">'
      +       'หากมีบัญชีนี้อยู่ในระบบ คุณจะได้รับอีเมลรีเซ็ตรหัสผ่าน<br>'
      +       'ภายในไม่กี่นาที — กรุณาเช็คโฟลเดอร์ Spam ด้วย'
      +     '</p>'
      +     '<div class="anv-auth-links">'
      +       '<a href="#" data-go="signin">← กลับเข้าสู่ระบบ</a>'
      +     '</div>'
      +   '</div>'

      + '</div>';
    document.body.appendChild(modal);

    // ── wire events
    modal.querySelector('.anv-auth-close').onclick = closeModal;
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

    modal.querySelectorAll('[data-go]').forEach((a) => {
      a.onclick = (e) => { e.preventDefault(); showPanel(a.dataset.go); };
    });

    modal.querySelector('#anvAuthGoogle').onclick = onGoogleClick;
    modal.querySelector('#anvAuthSigninForm').onsubmit = onSigninSubmit;
    modal.querySelector('#anvAuthSignupForm').onsubmit = onSignupSubmit;
    modal.querySelector('#anvAuthResetForm').onsubmit = onResetSubmit;
    modal.querySelector('#anvAuthResendBtn').onclick = onResendVerification;

    return modal;
  }

  function openModal(panel) {
    const modal = ensureModal();
    modal.classList.add('open');
    document.body.classList.add('anv-auth-open');
    showPanel(panel || 'signin');
  }
  function closeModal() {
    const modal = document.getElementById('anvAuthModal');
    if (modal) modal.classList.remove('open');
    document.body.classList.remove('anv-auth-open');
  }
  function showPanel(name) {
    const modal = document.getElementById('anvAuthModal');
    if (!modal) return;
    const titles = {
      signin: 'เข้าสู่ระบบ',
      signup: 'สมัครสมาชิก',
      reset:  'ลืมรหัสผ่าน',
      'verify-sent': 'ยืนยันอีเมล',
      'reset-sent':  'ส่งลิงก์รีเซ็ต',
    };
    modal.querySelector('#anvAuthTitle').textContent = titles[name] || '';
    modal.querySelectorAll('.anv-auth-panel').forEach((p) => {
      p.hidden = p.dataset.panel !== name;
    });
    // Clear messages
    ['anvAuthSigninMsg', 'anvAuthSignupMsg', 'anvAuthResetMsg'].forEach((id) => {
      const m = modal.querySelector('#' + id);
      if (m) { m.textContent = ''; m.classList.remove('error', 'ok'); }
    });
    // Focus first input
    const firstInput = modal.querySelector('.anv-auth-panel:not([hidden]) input');
    if (firstInput) setTimeout(() => firstInput.focus(), 50);
  }
  function setMsg(id, text, kind) {
    const m = document.getElementById(id);
    if (!m) return;
    m.textContent = text;
    m.classList.remove('error', 'ok');
    if (kind) m.classList.add(kind);
  }

  // ── Provider handlers ────────────────────────────────────
  async function onGoogleClick(e) {
    e && e.preventDefault();
    if (_isHostileWebView()) {
      closeModal();
      _showOpenInBrowserHelp();
      return;
    }
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await auth.signInWithPopup(provider);
      closeModal();
    } catch (err) {
      if (err && err.code === 'auth/popup-blocked') {
        setMsg('anvAuthSigninMsg', 'Popup ถูกบล็อก — อนุญาต popup แล้วลองใหม่', 'error');
      } else if (err && err.code === 'auth/popup-closed-by-user') {
        // user cancelled — no-op
      } else if (err && /missing initial state|sessionStorage/i.test(err.message || '')) {
        closeModal();
        _showOpenInBrowserHelp();
      } else {
        setMsg('anvAuthSigninMsg', _fbErrorTH(err), 'error');
      }
    }
  }

  async function onSigninSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const email = form.email.value.trim();
    const pwd = form.password.value;
    setMsg('anvAuthSigninMsg', 'กำลังเข้าสู่ระบบ…');
    try {
      const cred = await auth.signInWithEmailAndPassword(email, pwd);
      if (cred.user && !cred.user.emailVerified) {
        // Email user must verify first. Resend the verification just in
        // case the original got lost, and bounce to the "check email"
        // panel so they see what to do next.
        try { await cred.user.sendEmailVerification(); } catch (_) {}
        const target = document.getElementById('anvAuthVerifyTarget');
        if (target) target.textContent = cred.user.email || email;
        showPanel('verify-sent');
        // Sign out so they don't sit in a half-authed state with no claims
        await auth.signOut();
        return;
      }
      closeModal();
    } catch (err) {
      setMsg('anvAuthSigninMsg', _fbErrorTH(err), 'error');
    }
  }

  async function onSignupSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const email = form.email.value.trim();
    const pwd = form.password.value;
    const confirm = form.confirm.value;
    if (pwd !== confirm) {
      setMsg('anvAuthSignupMsg', 'รหัสผ่านยืนยันไม่ตรงกัน', 'error');
      return;
    }
    if (pwd.length < 8) {
      setMsg('anvAuthSignupMsg', 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร', 'error');
      return;
    }
    setMsg('anvAuthSignupMsg', 'กำลังสมัครสมาชิก…');
    try {
      const cred = await auth.createUserWithEmailAndPassword(email, pwd);
      await cred.user.sendEmailVerification();
      const target = document.getElementById('anvAuthVerifyTarget');
      if (target) target.textContent = email;
      // Sign out — user must verify email before they can sign in.
      await auth.signOut();
      showPanel('verify-sent');
    } catch (err) {
      setMsg('anvAuthSignupMsg', _fbErrorTH(err), 'error');
    }
  }

  async function onResetSubmit(e) {
    e.preventDefault();
    const email = e.target.email.value.trim();
    setMsg('anvAuthResetMsg', 'กำลังส่งลิงก์…');
    try {
      await auth.sendPasswordResetEmail(email);
      showPanel('reset-sent');
    } catch (err) {
      // Don't reveal whether the email exists — show generic success.
      // Phase 12 (TBD): consider rate-limiting on the client too.
      if (err && err.code === 'auth/invalid-email') {
        setMsg('anvAuthResetMsg', 'รูปแบบอีเมลไม่ถูกต้อง', 'error');
      } else {
        showPanel('reset-sent');
      }
    }
  }

  async function onResendVerification() {
    // The user might be signed-out at this point (we sign them out after
    // signup). Re-prompt them to enter credentials, then re-send.
    setMsg('anvAuthSigninMsg', 'หลังส่งใหม่ กรุณาเข้าสู่ระบบเพื่อกระตุ้นลิงก์ใหม่');
    showPanel('signin');
  }

  function _fbErrorTH(err) {
    if (!err) return 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ';
    const code = err.code || '';
    const map = {
      'auth/invalid-email':              'รูปแบบอีเมลไม่ถูกต้อง',
      'auth/user-not-found':             'ไม่พบบัญชีนี้ในระบบ',
      'auth/wrong-password':             'รหัสผ่านไม่ถูกต้อง',
      'auth/invalid-credential':         'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
      'auth/email-already-in-use':       'อีเมลนี้สมัครแล้ว — ลองเข้าสู่ระบบ หรือใช้ "ลืมรหัสผ่าน"',
      'auth/weak-password':              'รหัสผ่านอ่อนเกินไป — ต้องยาวอย่างน้อย 8 ตัว',
      'auth/too-many-requests':          'ลองพยายามมากเกินไป — กรุณารอสักครู่แล้วลองใหม่',
      'auth/network-request-failed':     'เชื่อมต่อเครือข่ายไม่ได้ — เช็คอินเทอร์เน็ตแล้วลองใหม่',
      'auth/popup-blocked':              'Popup ถูกบล็อก — อนุญาต popup แล้วลองใหม่',
      'auth/operation-not-allowed':      'ผู้ดูแลยังไม่ได้เปิด provider นี้ใน Firebase Console',
    };
    return map[code] || (err.message || 'เกิดข้อผิดพลาด');
  }

  // ── Hostile-WebView help modal (Phase 2.5) ───────────────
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
          + 'iOS: กดปุ่ม "..." มุมขวาบน → "เปิดใน Safari"</div>'
        : '<div style="margin-top:14px;font-size:11px;color:#64748b;line-height:1.6">'
          + 'Android: กดปุ่ม "⋮" → "เปิดในเบราว์เซอร์"</div>');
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

  // ── Click handler — signed-in vs signed-out ──────────────
  async function handleClick() {
    if (window.__anvAuth.user) {
      if (!confirm('ออกจากระบบ ' + window.__anvAuth.email + '?')) return;
      try { await auth.signOut(); }
      catch (e) { console.warn('signOut:', e && e.message); }
      return;
    }
    openModal('signin');
  }

  // ── Auth state listener (unchanged from Phase 2.5) ───────
  auth.onAuthStateChanged(async function (user) {
    if (!user) {
      window.__anvAuth = { user: null, email: '', organizationId: '', role: '', developer: false };
      try { localStorage.removeItem('inspect_current_org_id'); } catch (_) {}
      // 2026-05-28 — Clear developer-impersonation override keys on
      // sign-out so they don't leak across sessions. Previously a
      // developer who used the "view as tenant" UI in manager.html
      // and then signed out would still see that tenant's brand on
      // their next sign-in (even as a different user), because these
      // keys persisted in localStorage. The dev override is a
      // within-session inspection tool, not a persisted setting.
      try { localStorage.removeItem('inspect_dev_active_org_id'); } catch (_) {}
      try { localStorage.removeItem('inspect_dev_brand_org_id'); } catch (_) {}
      hideWaitingBanner();
      updateButton();
      return;
    }
    // ── Phase C — block sign-in for email-provider users whose
    //    address isn't verified yet. Google users are pre-verified
    //    by Google's identity layer and bypass this guard.
    const providerId = (user.providerData && user.providerData[0]
      && user.providerData[0].providerId) || '';
    if (providerId === 'password' && !user.emailVerified) {
      try {
        await user.sendEmailVerification();
        const target = document.getElementById('anvAuthVerifyTarget');
        if (target) target.textContent = user.email || '';
      } catch (_) {}
      await auth.signOut();
      openModal('verify-sent');
      return;
    }
    try {
      const token = await user.getIdTokenResult(true);
      const claims = token.claims || {};
      const organizationId = _canonicalOrgId(claims.organizationId || '');
      window.__anvAuth = {
        user: user,
        email: user.email || '',
        organizationId: organizationId,
        role: claims.role || '',
        developer: claims.developer === true
          || claims.role === 'developer'
          || organizationId === 'org_builtflow'
      };
      if (organizationId) {
        try { localStorage.setItem('inspect_current_org_id', organizationId); } catch (_) {}
      }
      if (!claims.organizationId || !claims.role) {
        // 2026-05-29 (Layer C) — Two onboarding paths for a user with no
        // org claim yet:
        //   • Magic link (?org=X): JOIN an existing tenant → admin-gated
        //     (requestAccess + waiting banner). Unchanged.
        //   • No ?org: brand-new customer → self-provision their OWN org
        //     and get immediate access (no admin wait).
        const magicOrg = _readMagicOrg();
        if (magicOrg) {
          await triggerRequestAccess(user);
          showWaitingBanner(user);
        } else {
          const prov = await triggerSelfProvision(user);
          if (prov && prov.ok && prov.organizationId) {
            // New claims set server-side — force a fresh token + reload so
            // the app boots inside the new org context.
            try { await user.getIdToken(true); } catch (_) {}
            window.location.reload();
            return;
          }
          // Provision failed / deferred → fall back to the admin-gated
          // path so the user is never left with no route in.
          await triggerRequestAccess(user);
          showWaitingBanner(user);
        }
      } else {
        const exp = Number(claims.expiresAt || 0);
        if (exp > 0 && Date.now() > exp) {
          showWaitingBanner(user, true);
        } else {
          hideWaitingBanner();
        }
      }
      try {
        window.dispatchEvent(new CustomEvent('anv:auth-changed', { detail: { claims, user } }));
      } catch (_) {}
    } catch (e) {
      console.warn('getIdTokenResult:', e && e.message);
      window.__anvAuth.user = user;
    }
    updateButton();
  });

  // 2026-05-22 (Phase A.2) — Magic-URL onboarding. Parse `?org=` from
  // the landing URL on first page load and persist to localStorage so
  // it survives the Google OAuth redirect / Email-verification round-
  // trip. Pass it to cloudFn_requestAccess on first sign-in; the CF
  // validates against tenants/{orgId} and stamps pendingOrgId on the
  // user doc so the right admin sees the pending request.
  (function _captureMagicOrg() {
    try {
      const params = new URLSearchParams(window.location.search);
      const org = _canonicalOrgId((params.get('org') || '').toLowerCase().replace(/[^a-z0-9_-]/g, ''));
      if (org && /^org_[a-z0-9_-]{2,32}$/.test(org)) {
        localStorage.setItem('anvInviteOrg', org);
      }
    } catch (_) {}
  })();

  function _readMagicOrg() {
    try { return localStorage.getItem('anvInviteOrg') || ''; } catch (_) { return ''; }
  }

  // 2026-05-29 (Layer C) — signup tier hint. The landing "ทดลองใช้" CTA
  // links to /?utm_campaign=trial; index.html captures that into
  // localStorage (NOT sessionStorage — it must survive the email-verify
  // round-trip which opens a fresh tab/session) so we can request the
  // 30-day no-watermark trial. Anything else (direct web signup) defaults
  // to the watermarked free tier — admin can upgrade later.
  function _readSignupTier() {
    try {
      return localStorage.getItem('anv_signup_tier') === 'trial' ? 'trial' : 'free';
    } catch (_) { return 'free'; }
  }

  async function triggerSelfProvision(user) {
    try {
      if (typeof firebase.functions !== 'function') return null;
      const fn = firebase.functions().httpsCallable('cloudFn_selfProvision');
      const res = await fn({
        email: user.email || '',
        displayName: user.displayName || '',
        tier: _readSignupTier()
      });
      try { localStorage.removeItem('anv_signup_tier'); } catch (_) {}
      return (res && res.data) ? res.data : null;
    } catch (e) {
      console.warn('selfProvision:', e && e.message);
      return null;
    }
  }

  async function triggerRequestAccess(user) {
    try {
      if (typeof firebase.functions !== 'function') return;
      const fn = firebase.functions().httpsCallable('cloudFn_requestAccess');
      const payload = {
        email: user.email || '',
        displayName: user.displayName || ''
      };
      const magicOrg = _readMagicOrg();
      if (magicOrg) payload.requestedOrgId = magicOrg;
      const res = await fn(payload);
      // Clear the marker once the CF acknowledges (whether it
      // accepted the org or silently dropped it). Leaves the
      // localStorage clean for the next signup on the same device.
      try { localStorage.removeItem('anvInviteOrg'); } catch (_) {}
      return res;
    } catch (e) {
      console.warn('requestAccess:', e && e.message);
    }
  }

  // ── Waiting banner (unchanged from Phase 2.5) ────────────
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
