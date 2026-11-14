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

  // ── Line icons (inline SVG) for the auth button ───────────
  const ICON_KEY  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:1em;height:1em;vertical-align:-0.15em;margin-right:.4em"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2M16 7l3 3M14 9l3 3"/></svg>';
  const ICON_USER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:1em;height:1em;vertical-align:-0.15em;margin-right:.4em"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  // Escape user-controlled text (email) before innerHTML — XSS guard.
  function _escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // ── UI injection ──────────────────────────────────────────
  function injectButton() {
    const right = document.querySelector('.header-right');
    if (!right || document.getElementById('anvAuthBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'anvAuthBtn';
    btn.type = 'button';
    btn.className = 'btn btn-white btn-sm';
    btn.style.marginLeft = '6px';
    btn.innerHTML = ICON_KEY + 'Sign In';
    btn.onclick = handleClick;
    right.appendChild(btn);
  }

  function updateButton() {
    const btn = document.getElementById('anvAuthBtn');
    if (!btn) return;
    const u = window.__anvAuth;
    if (u.user) {
      const name = (u.email || u.user.uid).split('@')[0]
        + (u.role ? ' (' + u.role + ')' : '');
      btn.innerHTML = ICON_USER + _escHtml(name);
      btn.title = 'Sign out: ' + (u.email || u.user.uid);
    } else {
      btn.innerHTML = ICON_KEY + 'Sign In';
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
      // Bug fix (2026-05-31): an email that already has a Firebase Auth
      // account (e.g. signed up earlier, then Denied/Revoked by an admin —
      // revoke clears claims but KEEPS the Auth account) cannot sign up
      // again — Firebase throws auth/email-already-in-use, leaving the user
      // stuck on the signup form. Re-route them to SIGN IN instead: signing
      // in with no org claim self-provisions a fresh org (immediate access),
      // so a denied user can return. Prefill the email for convenience.
      if (err && err.code === 'auth/email-already-in-use') {
        showPanel('signin');
        try {
          var signinEmail = document.querySelector('.anv-auth-panel[data-panel="signin"] input[name="email"]');
          if (signinEmail) signinEmail.value = email;
        } catch (_) {}
        setMsg('anvAuthSigninMsg',
          'อีเมลนี้มีบัญชีอยู่แล้ว — เข้าสู่ระบบเพื่อใช้งานต่อได้เลย (ลืมรหัสผ่าน? ใช้ลิงก์ด้านล่าง)', 'error');
        return;
      }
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
      // P0 2026-11-14 — drop the shared token read so signing back in (e.g.
      // after an admin renews an expired account) reads the new claims.
      try { if (window.__anvTokenInvalidate) window.__anvTokenInvalidate(); else window.__anvTokenP = null; } catch (_) {}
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
      // P0 2026-11-14 (speed): share the page's single token read with
      // firestore.js (_anvTokenResult). Forces a refresh only when claims are
      // missing or the token is >10 min old. Pages without firestore.js
      // keep the old forced read.
      const token = (typeof window.__anvTokenResult === 'function')
        ? await window.__anvTokenResult(user)
        : await user.getIdTokenResult(true);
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
          showWaitingBanner(user, 'pending', claims);
        } else if (_provisionReloadAttempted()) {
          // Fix #2 (reload-loop guard): we already self-provisioned and
          // reloaded once, yet the org claim STILL isn't on the token.
          // Do NOT provision + reload again (would loop). Surface a retry
          // instead. requestAccess gives the founder a manual fallback.
          await triggerRequestAccess(user);
          showWaitingBanner(user, 'provisionError', claims);
        } else {
          _showProvisioningOverlay();           // Fix #3: loading state
          const prov = await triggerSelfProvision(user);
          if (prov && prov.ok && prov.organizationId) {
            // New claims set server-side — mark the attempt, force a fresh
            // token, then reload into the new org context.
            _markProvisionReload();
            try { await user.getIdToken(true); } catch (_) {}
            try { if (window.__anvTokenInvalidate) window.__anvTokenInvalidate(); } catch (_) {}
            window.location.reload();
            return;
          }
          // Fix #4: provision failed (network/etc) — NOT a wait-for-admin
          // situation for a self-serve customer. Fire requestAccess as a
          // founder-visible safety net, but tell the user honestly + offer
          // retry rather than the misleading "รออนุมัติจาก admin".
          // P1.1 (2026-06-07): free self-serve succeeds above (ok+orgId). A
          // server-gated TRIAL returns reason 'trial-needs-approval' — that IS a
          // wait-for-admin situation → show the clear 'pending' banner. A genuine
          // failure (null/network) stays 'provisionError' (retry). ('self-signup-
          // closed' kept for back-compat if free is ever fully closed.)
          _hideProvisioningOverlay();
          await triggerRequestAccess(user);
          var _gated = prov && (prov.reason === 'trial-needs-approval' || prov.reason === 'self-signup-closed');
          showWaitingBanner(user, _gated ? 'pending' : 'provisionError', claims);
        }
      } else {
        // Has a real org claim — clear the one-shot reload guard so a
        // future (e.g. revoked-then-reapproved) cycle can provision again.
        _clearProvisionReload();
        const exp = Number(claims.expiresAt || 0);
        if (exp > 0 && Date.now() > exp) {
          showWaitingBanner(user, 'expired', claims);
        } else {
          // P2 (2026-06-07) — enforce the ≤3-device cap before granting the
          // app. Fails open on error so a transient registry blip never
          // locks out an active user.
          await _enforceDeviceLimit(user, claims);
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

  // ── P2 — Device limit gate (2026-06-07) ─────────────────────
  // A stable per-device id persisted in localStorage. Clearing storage =
  // a "new" device (acceptable: the 3-cap + self-service removal handles it).
  // Returns a stable per-device id, or '' if storage can't persist one. An
  // empty id makes _enforceDeviceLimit SKIP the gate (fail-open) — never
  // register an unstable id, which would otherwise accumulate a fresh device
  // every reload and trap a localStorage-blocked user in a block/remove loop.
  function _deviceId() {
    var k = 'inspect_device_id';
    try {
      var v = localStorage.getItem(k);
      if (v && /^[A-Za-z0-9_-]{8,64}$/.test(v)) return v;
      v = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
        : ('dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
      v = v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
      if (v.length < 8) v = (v + 'xxxxxxxx').slice(0, 12);
      localStorage.setItem(k, v);
      // Confirm it actually persisted (private mode / quota can silently drop).
      return localStorage.getItem(k) === v ? v : '';
    } catch (_) {
      return '';   // storage unavailable → no stable id → skip the cap
    }
  }
  function _deviceLabel() {
    try {
      var ua = navigator.userAgent || '';
      var os = /Windows/.test(ua) ? 'Windows'
        : /Android/.test(ua) ? 'Android'
        : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
        : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
        : /Linux/.test(ua) ? 'Linux' : 'อุปกรณ์';
      var br = /Line\//i.test(ua) ? 'LINE'
        : /Edg\//.test(ua) ? 'Edge'
        : /Chrome\//.test(ua) ? 'Chrome'
        : /Firefox\//.test(ua) ? 'Firefox'
        : /Safari\//.test(ua) ? 'Safari' : '';
      return (os + (br ? ' · ' + br : '')).slice(0, 80);
    } catch (_) { return 'อุปกรณ์'; }
  }
  // Returns nothing; either hides the banner (allowed) or shows the
  // device-limit block screen. FAILS OPEN — a transient registry error
  // must never lock out a paying user (this is anti-abuse, not security).
  async function _enforceDeviceLimit(user, claims) {
    var isDev = !!(claims && (claims.developer === true || claims.role === 'developer'
      || _canonicalOrgId(claims.organizationId || '') === 'org_builtflow'));
    if (isDev) { hideWaitingBanner(); return; }
    var did = _deviceId();
    // No stable device id (storage blocked) → fail open, skip the cap.
    if (!did) { hideWaitingBanner(); return; }
    // P0 2026-11-14 (speed) — this callable ran on EVERY page load and the
    // page waited for it before loading data. A device that was allowed in
    // the last 12 hours skips the call. A blocked result is never cached, so
    // the cap still applies at the next check.
    var okKey = 'anv_device_ok_' + (user && user.uid ? user.uid : '');
    try {
      var lastOk = Number(localStorage.getItem(okKey) || 0);
      if (lastOk && (Date.now() - lastOk) < 12 * 3600 * 1000) { hideWaitingBanner(); return; }
    } catch (_) { /* storage blocked: fall through to the live check */ }
    try {
      if (typeof firebase.functions !== 'function') { hideWaitingBanner(); return; }
      var fn = firebase.functions().httpsCallable('cloudFn_registerDevice');
      var res = await fn({ deviceId: did, label: _deviceLabel(), ua: navigator.userAgent || '' });
      var data = (res && res.data) || {};
      if (data.allowed === false) {
        try { localStorage.removeItem(okKey); } catch (_) {}
        showWaitingBanner(user, 'device-limit', claims, data);
      } else {
        try { localStorage.setItem(okKey, String(Date.now())); } catch (_) {}
        hideWaitingBanner();
      }
    } catch (e) {
      console.warn('registerDevice:', e && e.message);
      hideWaitingBanner();
    }
  }

  // ── Layer C provision UX helpers (2026-05-29) ───────────────
  // One-shot reload guard: self-provision sets claims server-side then
  // reloads to pick them up. If the claim somehow isn't on the token
  // after that single reload, we must NOT provision+reload again (infinite
  // loop). The flag is per-tab (sessionStorage) and cleared once a real
  // org claim is present.
  function _provisionReloadAttempted() {
    try { return sessionStorage.getItem('anv_provision_reloaded') === '1'; } catch (_) { return false; }
  }
  function _markProvisionReload() {
    try { sessionStorage.setItem('anv_provision_reloaded', '1'); } catch (_) {}
  }
  function _clearProvisionReload() {
    try { sessionStorage.removeItem('anv_provision_reloaded'); } catch (_) {}
  }
  function _showProvisioningOverlay() {
    if (document.getElementById('anvProvisioningOverlay')) return;
    const o = document.createElement('div');
    o.id = 'anvProvisioningOverlay';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(15,78,73,0.97);z-index:9998;'
      + 'display:flex;flex-direction:column;align-items:center;justify-content:center;'
      + 'color:#fff;text-align:center;padding:32px';
    o.innerHTML = ''
      + '<div style="width:38px;height:38px;border:3px solid rgba(255,255,255,.3);'
      + 'border-top-color:#fff;border-radius:50%;animation:anvSpin .8s linear infinite;'
      + 'margin-bottom:20px"></div>'
      + '<div style="font-size:20px;font-weight:800;margin-bottom:8px">กำลังเตรียมพื้นที่ทำงาน...</div>'
      + '<div style="font-size:13px;opacity:.85">สร้างองค์กรของคุณและเปิดสิทธิ์การใช้งาน</div>'
      + '<style>@keyframes anvSpin{to{transform:rotate(360deg)}}</style>';
    document.body.appendChild(o);
  }
  function _hideProvisioningOverlay() {
    const o = document.getElementById('anvProvisioningOverlay');
    if (o) o.remove();
  }
  function _lineRenewUrl(user, claims) {
    const org = (claims && claims.organizationId) || '';
    const msg = 'สวัสดีครับ ขอต่ออายุการใช้งาน PiChang Inspect'
      + (org ? ' — Org: ' + org : '')
      + (user && user.email ? ' (' + user.email + ')' : '');
    return 'https://line.me/R/ti/p/@037phvik?text=' + encodeURIComponent(msg);
  }
  function _actionButton(label, onclick, bg, fg) {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:11px 22px;border:0;border-radius:8px;font-weight:700;'
      + 'cursor:pointer;font-size:14px;background:' + bg + ';color:' + fg;
    b.onclick = onclick;
    return b;
  }
  function _actionLink(label, href, bg) {
    const a = document.createElement('a');
    a.textContent = label;
    a.href = href; a.target = '_blank'; a.rel = 'noopener';
    a.style.cssText = 'padding:11px 22px;border-radius:8px;font-weight:700;font-size:14px;'
      + 'text-decoration:none;background:' + bg + ';color:#fff';
    return a;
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

  // ── Full-screen status banner ───────────────────────────────
  // mode: 'pending' (default) | 'expired' | 'provisionError'
  // claims (optional) lets us tailor the renewal CTA: an org owner /
  // admin renews via LINE OA; a plain tenant member is told to contact
  // their company admin.
  function showWaitingBanner(user, mode, claims, extra) {
    if (mode === true) mode = 'expired';   // backward-compat with old call
    if (!mode) mode = 'pending';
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
        + '<div style="font-size:22px;font-weight:800;margin-bottom:10px" id="anvWaitingTitle"></div>'
        + '<div id="anvWaitingEmail" style="font-size:14px;opacity:.85;margin-bottom:18px"></div>'
        + '<div style="font-size:13px;line-height:1.6;max-width:480px;opacity:.85" id="anvWaitingBody"></div>'
        + '<div id="anvWaitingActions" style="display:flex;gap:12px;flex-wrap:wrap;'
        + 'justify-content:center;margin-top:24px"></div>';
      document.body.appendChild(banner);
    }
    document.getElementById('anvWaitingEmail').textContent = 'อีเมล: ' + (user.email || user.uid);
    const iconEl = document.getElementById('anvWaitingIcon');
    const titleEl = document.getElementById('anvWaitingTitle');
    const bodyEl = document.getElementById('anvWaitingBody');
    const actions = document.getElementById('anvWaitingActions');
    actions.innerHTML = '';
    const isAdminOwner = !!(claims && claims.role === 'admin');

    const isDeveloper = !!(claims && (claims.developer === true || claims.role === 'developer'));

    if (mode === 'expired') {
      iconEl.textContent = '⏰';
      titleEl.textContent = 'สิทธิ์การใช้งานหมดอายุแล้ว';
      if (isDeveloper) {
        // A developer is lifetime (expiresAt=0). A past expiresAt on the token
        // means the CLAIM is stale (e.g. an admin just re-minted it via the
        // Manager "Update" path) — not a real expiry. Offer a token refresh to
        // pick up the corrected claim. We do NOT bypass the gate: if the server
        // claim is genuinely still expired, this banner returns on reload (the
        // Firestore rules would reject every op anyway, so masking it would
        // only produce a silently-broken app). Devs never renew via LINE OA.
        iconEl.textContent = '🔄';
        titleEl.textContent = 'สิทธิ์ developer ค้าง (token เก่า)';
        bodyEl.innerHTML = 'บัญชี developer เป็นแบบไม่หมดอายุ — token ในเครื่องเก่า<br>'
          + 'กด "รีเฟรชสิทธิ์" เพื่อโหลดสิทธิ์ใหม่. หากยังไม่หาย แจ้ง platform admin '
          + 'กด Update ที่บัญชีของคุณใน Manager แล้วลองใหม่';
        actions.appendChild(_actionButton('🔄 รีเฟรชสิทธิ์', function () {
          user.getIdToken(true)
            .then(function () { window.location.reload(); })
            .catch(function () { window.location.reload(); });
        }, '#fff', '#0F4E49'));
      } else if (isAdminOwner) {
        // Fix #1 — a self-serve / org-owner renews via LINE OA, NOT a
        // mythical "admin". Give them the actionable renewal channel right
        // here (the billing banner is hidden behind this overlay).
        bodyEl.innerHTML = 'ทดลอง/สิทธิ์การใช้งานหมดอายุแล้ว — ต่ออายุเพื่อใช้งานต่อเนื่อง';
        actions.appendChild(_actionLink('💬 ต่ออายุผ่าน LINE OA', _lineRenewUrl(user, claims), '#06C755'));
      } else {
        bodyEl.innerHTML = 'กรุณาติดต่อ admin ของบริษัทเพื่อต่ออายุ<br>'
          + 'หลัง admin ต่ออายุ — กดออกจากระบบแล้วเข้าใหม่';
      }
    } else if (mode === 'provisionError') {
      // Fix #4 — a self-serve customer whose provision hit a transient
      // error. Offer retry, not the misleading "รออนุมัติจาก admin".
      iconEl.textContent = '⚠️';
      titleEl.textContent = 'เปิดใช้งานไม่สำเร็จชั่วคราว';
      bodyEl.innerHTML = 'เกิดข้อผิดพลาดระหว่างเปิดใช้งาน — กดลองใหม่อีกครั้ง<br>'
        + 'หากยังไม่ได้ ทีมงานจะช่วยเปิดให้ภายใน 24 ชม. หรือทักทาย LINE OA';
      actions.appendChild(_actionButton('🔄 ลองใหม่', function () {
        _clearProvisionReload();
        window.location.reload();
      }, '#fff', '#0F4E49'));
      actions.appendChild(_actionLink('💬 LINE OA', _lineRenewUrl(user, claims), '#06C755'));
    } else if (mode === 'device-limit') {
      // P2 — too many devices. Show the registered devices + let the user
      // self-remove one to free a slot (DENY 4th, not evict-oldest).
      iconEl.textContent = '📵';
      var _max = (extra && extra.max) || 3;
      var _list = (extra && extra.devices) || [];
      titleEl.textContent = 'อุปกรณ์เกินกำหนด (สูงสุด ' + _max + ' เครื่อง)';
      bodyEl.innerHTML = 'บัญชีนี้ลงทะเบียนครบ ' + _list.length + ' เครื่องแล้ว — '
        + 'หากต้องการใช้เครื่องนี้ โปรดลบเครื่องที่ไม่ใช้ออก 1 เครื่องก่อน';
      _list.forEach(function (d) {
        var when = d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleDateString('th-TH') : '';
        var btn = _actionButton('🗑 ' + (d.label || 'อุปกรณ์') + (when ? ' · ใช้ล่าสุด ' + when : ''),
          function () {
            btn.disabled = true; btn.textContent = 'กำลังลบ...';
            firebase.functions().httpsCallable('cloudFn_removeDevice')({ deviceId: d.deviceId })
              .then(function () { window.location.reload(); })
              .catch(function (e) {
                btn.disabled = false; btn.textContent = 'ลบไม่สำเร็จ — ลองใหม่';
                console.warn('removeDevice:', e && e.message);
              });
          }, '#fff', '#0F4E49');
        actions.appendChild(btn);
      });
    } else {
      iconEl.textContent = '✋';
      titleEl.textContent = 'รออนุมัติจาก admin';
      bodyEl.innerHTML = 'ระบบส่งคำขอเข้าใช้งานไปยัง admin แล้ว ปกติใช้เวลาไม่เกิน 24 ชม.<br>'
        + 'หลัง admin อนุมัติ — กดออกจากระบบแล้วเข้าใหม่อีกครั้งเพื่อโหลดสิทธิ์';
    }
    // Sign-out is always available.
    actions.appendChild(_actionButton('ออกจากระบบ', function () { auth.signOut(); },
      'rgba(255,255,255,.15)', '#fff'));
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
