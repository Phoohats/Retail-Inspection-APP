/* eslint-disable */
// ============================================================
// anvinest-billing.js
//
// Scenario A first-paying-customer prep (2026-05-28):
// reads tenant subscription state once per session, exposes it
// globally, and injects a countdown / expired banner so admin
// can sell manual upgrades by PromptPay without any plan/
// invoice tables in place yet.
//
// Source of truth:
//   tenants/{orgId} doc, optional fields:
//     subscription:         'free' | 'trial_solo' | 'solo'   (default 'free')
//     subscriptionExpiresAt: number (epoch ms) | 0 = lifetime
//     subscriptionNote:     string (admin-only, e.g. "paid via PromptPay 2026-05-30")
//
// Global API:
//   window.__anvBilling.ready          — Promise<void> resolved after load
//   window.__anvBilling.subscription   — 'free' | 'trial_solo' | 'solo'
//   window.__anvBilling.expiresAt      — number | 0
//   window.__anvBilling.isFree()       — boolean
//   window.__anvBilling.daysRemaining()— number | Infinity (when expiresAt=0)
//   window.__anvBilling.refresh()      — re-read from Firestore
//
// Banner injection: runs after DOMContentLoaded + anv:auth-changed.
// ============================================================

(function (root) {
  'use strict';

  // 2026-05-28 — Default semantic flipped after user-reported bug.
  // OLD (wrong): default = 'free' → watermark on until proven paid.
  //              This penalised every granted tenant member whose
  //              admin hadn't manually set tenants/{orgId}.subscription
  //              in Firebase Console — i.e. virtually everyone in the
  //              real world.
  // NEW (right): default = '' (unknown). Watermark is on ONLY when
  //              EITHER (a) subscription === 'free' (explicit downgrade
  //              of a previously-paid customer) OR (b) the user has no
  //              tenant membership at all (anonymous / free trial /
  //              pre-approval). Being a member of any real tenant =
  //              paid by default, no watermark, no operator step needed.
  // See _isFree() below.
  const DEFAULT_SUB = '';
  const EXPLICIT_FREE = 'free';

  // 2026-05-30 — Dynamic PromptPay QR (free, no gateway, primary path). Set the
  // merchant PromptPay ID via window.__ANV_PROMPTPAY_ID or branding config.
  // The Omise auto-confirm path stays shelved behind window.ANV_OMISE_ENABLED
  // (off until KYC + OMISE_SECRET_KEY are set up).
  const SOLO_PRICE_THB = 590;
  // 2026-06-07 — Subscription billing PromptPay is the PLATFORM (BuildFlow)
  // account, NOT the tenant's. It is developer-controlled (legacy global
  // /config/branding.promptPayId, rule: write if isDeveloper) and surfaced via
  // AnvBranding.platformPromptPayId() / window.__ANV_PROMPTPAY_ID. We deliberately
  // do NOT fall back to AnvBranding.read().promptPayId — that is the tenant brand
  // doc an org admin can write, so the renewal QR must never source from it (else a
  // customer's "pay BuildFlow" QR would point to their own account).
  function _promptPayId() {
    try {
      if (root.__ANV_PROMPTPAY_ID) return String(root.__ANV_PROMPTPAY_ID);
      if (root.AnvBranding && typeof root.AnvBranding.platformPromptPayId === 'function') {
        return String(root.AnvBranding.platformPromptPayId() || '');
      }
    } catch (_) {}
    return '';   // unset → renewal modal degrades to LINE OA (safe)
  }

  const state = {
    subscription: DEFAULT_SUB,
    expiresAt: 0,
    note: '',
    organizationId: '',
    loaded: false
  };

  function _getDb() {
    try { return (typeof firebase !== 'undefined' && firebase.firestore) ? firebase.firestore() : null; }
    catch (_) { return null; }
  }

  function _currentOrgId() {
    return (root.__anvAuth && root.__anvAuth.organizationId) || '';
  }

  // 2026-05-28 — self-heal helper. If the user just got approved by an
  // admin but their ID token is still pre-approval (cached up to ~1 h),
  // claims have no organizationId yet → __anvAuth.organizationId is ''
  // → billing defaults to 'free' → watermark shows for someone who's
  // actually on a paid tenant. Force-refresh once to pick up the new
  // claims, but only if we have an active Firebase user.
  let _selfHealAttempted = false;
  async function _trySelfHealOrgClaim() {
    if (_selfHealAttempted) return false;
    _selfHealAttempted = true;
    try {
      if (typeof firebase === 'undefined' || !firebase.auth) return false;
      const user = firebase.auth().currentUser;
      if (!user) return false;
      // forceRefresh:true = new network call to Firebase Auth, returns
      // a fresh ID token with the latest claims. Updates __anvAuth via
      // anvinest-auth.js's onIdTokenChanged listener if one exists,
      // otherwise we just re-read the next time anyway.
      await user.getIdTokenResult(true);
      return true;
    } catch (e) {
      console.warn('[billing] self-heal getIdTokenResult failed:', e && e.message);
      return false;
    }
  }

  async function _loadFromFirestore() {
    const db = _getDb();
    let orgId = _currentOrgId();
    // Self-heal: if signed-in but no org claim, force-refresh token once.
    if (db && !orgId && typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) {
      const healed = await _trySelfHealOrgClaim();
      if (healed) {
        // anvinest-auth.js's onAuthStateChanged listener updates __anvAuth
        // on token change — give it a tick to settle then re-read.
        await new Promise(function (r) { setTimeout(r, 250); });
        orgId = _currentOrgId();
      }
    }
    if (!db || !orgId) {
      state.subscription = DEFAULT_SUB;
      state.expiresAt = 0;
      state.note = '';
      state.organizationId = '';
      state.loaded = true;
      return;
    }
    try {
      const snap = await db.collection('tenants').doc(orgId).get();
      const data = snap.exists ? (snap.data() || {}) : {};
      state.subscription = (typeof data.subscription === 'string' && data.subscription) || DEFAULT_SUB;
      state.expiresAt = Number(data.subscriptionExpiresAt || 0);
      state.note = String(data.subscriptionNote || '');
      state.organizationId = orgId;
    } catch (e) {
      // Permission denied for unauthenticated visitors is expected — keep
      // defaults. For authed users it's a sign that the rule isn't allowing
      // the read; log loudly so it shows up in diagnose().
      console.warn('[billing] load failed (will use defaults):', e && e.message);
      window.__billingLastError = {
        code: (e && e.code) || 'unknown',
        message: (e && e.message) || String(e),
        orgId: orgId,
        at: new Date().toISOString()
      };
      state.subscription = DEFAULT_SUB;
      state.expiresAt = 0;
      state.note = '';
      state.organizationId = orgId;
    }
    state.loaded = true;
  }

  function _daysRemaining() {
    if (!state.expiresAt) return Infinity;
    const ms = state.expiresAt - Date.now();
    return Math.ceil(ms / (24 * 60 * 60 * 1000));
  }

  // 2026-05-28 — LINE OA prefill helpers. Each touchpoint sends a
  // different opening line so admin (founder) sees the context the
  // user came from without having to ask.
  const LINE_OA_BASE = 'https://line.me/R/ti/p/@037phvik';
  function _lineUrl(source) {
    const days = _daysRemaining();
    const sub = state.subscription || 'unknown';
    let msg;
    switch (source) {
      case 'banner-expired':
        msg = 'สวัสดีครับ บัญชีหมดอายุแล้ว อยากต่ออายุ Solo plan ครับ — Org ID: ' + (state.organizationId || '(ไม่ทราบ)');
        break;
      case 'banner-t7':
        msg = 'สวัสดีครับ บัญชีใกล้หมดอายุ (เหลือ ' + days + ' วัน) อยากต่ออายุ Solo plan ครับ — Org ID: ' + (state.organizationId || '(ไม่ทราบ)');
        break;
      case 'menu':
        msg = 'สวัสดีครับ สนใจอัปเกรด Solo plan ครับ' + (state.organizationId ? ' — Org ID: ' + state.organizationId : '');
        break;
      case 'pdf':
        msg = 'สวัสดีครับ สอบถามแพ็คเกจปลดลายน้ำใน PDF ครับ' + (state.organizationId ? ' — Org ID: ' + state.organizationId : '');
        break;
      case 'modal':
        msg = 'สวัสดีครับ ส่งสลิปต่ออายุ Solo plan ครับ — Org ID: ' + (state.organizationId || '(ไม่ทราบ)') + ' · sub: ' + sub;
        break;
      default:
        msg = 'สวัสดีครับ สอบถามแพ็คเกจ PiChang Inspect ครับ';
    }
    return LINE_OA_BASE + '?text=' + encodeURIComponent(msg);
  }

  function _isFree() {
    // Watermark fires when EITHER:
    //   - subscription is explicitly the string 'free' (admin downgraded
    //     a previously paid customer), OR
    //   - the user is not a member of any tenant (no organizationId in
    //     claim) — i.e. anonymous visitor or pre-approval trial.
    // Being a tenant member with unset/missing subscription field = PAID
    // by default. The operator no longer needs to set a flag manually for
    // every customer just to suppress the watermark.
    if (state.subscription === EXPLICIT_FREE) return true;
    if (!state.organizationId) return true;
    return false;
  }

  // ── Banner UI ──────────────────────────────────────────────
  // Inject above .main if present; otherwise below the status bar.
  // Idempotent — removes previous banner before re-inject.
  function _renderBanner() {
    const existing = document.getElementById('anvBillingBanner');
    if (existing) existing.remove();

    // Signed-out visitors see the mock-landing page — no billing banner there.
    if (!root.__anvAuth || !root.__anvAuth.user) return;

    const days = _daysRemaining();
    let kind = null; // 't7' | 'expired' | null
    if (state.expiresAt && days <= 0) kind = 'expired';
    else if (state.expiresAt && days <= 7) kind = 't7';
    if (!kind) return;

    const banner = document.createElement('div');
    banner.id = 'anvBillingBanner';
    const bg = (kind === 'expired') ? '#FDECEC' : '#FFF8E1';
    const fg = (kind === 'expired') ? '#9A1F1F' : '#7A5A00';
    const border = (kind === 'expired') ? '#F5B5B5' : '#F0DCA0';
    banner.style.cssText = [
      'background:' + bg,
      'color:' + fg,
      'border:1px solid ' + border,
      'border-radius:6px',
      'padding:12px 16px',
      'margin:12px 16px 0',
      'display:flex',
      'gap:14px',
      'align-items:center',
      'flex-wrap:wrap',
      'font-size:14px',
      'line-height:1.45'
    ].join(';');

    const headline = (kind === 'expired')
      ? '⚠️ บัญชีหมดอายุการใช้งานแล้ว'
      : '⏰ เหลืออีก ' + days + ' วัน บัญชีจะหมดอายุ';
    const sub = (kind === 'expired')
      ? 'การสร้างห้อง / สร้างรายงานใหม่ถูกระงับชั่วคราว — ติดต่อแอดมินเพื่อต่ออายุ'
      : 'ต่ออายุก่อนครบเพื่อใช้งานต่อเนื่อง — แสดง PDF ปลอดลายน้ำ + ฟีเจอร์ครบ';

    banner.innerHTML =
      '<div style="font-weight:600;font-size:15px">' + headline + '</div>' +
      '<div style="flex:1;min-width:200px">' + sub + '</div>' +
      '<button type="button" id="anvBillingCta" style="' +
      'background:' + (kind === 'expired' ? '#9A1F1F' : '#7A5A00') + ';' +
      'color:#fff;border:none;border-radius:4px;padding:8px 14px;' +
      'font-size:13px;font-weight:600;cursor:pointer">ต่ออายุ / ติดต่อ</button>';

    // Insert above .main (page-level), or fallback to body start.
    const main = document.querySelector('.main');
    if (main && main.parentNode) main.parentNode.insertBefore(banner, main);
    else document.body.insertBefore(banner, document.body.firstChild);

    const cta = document.getElementById('anvBillingCta');
    if (cta) cta.addEventListener('click', function () {
      // Open LINE OA with context-aware prefill in a new tab + open
      // the renew modal in the foreground for the QR + slip instructions.
      // Users on mobile typically have LINE installed, so the prefill
      // chat works; on desktop the modal QR is the primary surface.
      const source = (kind === 'expired') ? 'banner-expired' : 'banner-t7';
      window.open(_lineUrl(source), '_blank', 'noopener');
      _showRenewModal();
    });
  }

  // 2026-05-28 — Header upgrade button. Mounts a small "💎 Upgrade"
  // pill into .header-right that opens LINE OA + the renew modal.
  // Visibility rules:
  //   - subscription === 'free' (explicit downgrade) → always show
  //   - subscription === 'trial_solo' AND daysRemaining ≤ 30 → show
  //     (the whole trial — gives user a path to convert any time)
  //   - paid (e.g. 'solo', 'enterprise') → hide
  //   - no organizationId / not signed in → hide
  // Idempotent.
  function _renderUpgradeMenuButton() {
    const existing = document.getElementById('anvUpgradeMenuBtn');
    if (existing) existing.remove();

    if (!root.__anvAuth || !root.__anvAuth.user) return;
    if (!state.organizationId) return;

    const sub = state.subscription;
    const days = _daysRemaining();
    let label = null;
    let kind = null;
    if (sub === EXPLICIT_FREE) {
      label = '💎 Upgrade';
      kind = 'menu';
    } else if (sub === 'trial_solo' && days !== Infinity && days <= 30) {
      label = days <= 7 ? '⏰ ต่ออายุ' : '💎 ต่ออายุ';
      kind = days <= 7 ? 'banner-t7' : 'menu';
    } else {
      return; // paid tier — hide
    }

    const target = document.querySelector('.header-right')
                 || document.querySelector('.app-header')
                 || document.body;
    if (!target) return;

    const btn = document.createElement('a');
    btn.id = 'anvUpgradeMenuBtn';
    btn.href = _lineUrl(kind);
    btn.target = '_blank';
    btn.rel = 'noopener';
    btn.textContent = label;
    btn.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:4px',
      'padding:6px 12px',
      'border-radius:6px',
      'background:linear-gradient(135deg,#0F4E49 0%,#B88A44 100%)',
      'color:#fff',
      'font-size:13px',
      'font-weight:600',
      'text-decoration:none',
      'cursor:pointer',
      'margin-right:6px',
      'border:none',
      'white-space:nowrap'
    ].join(';');
    btn.title = sub === EXPLICIT_FREE
      ? 'ลูกค้า Free plan — ปลดลายน้ำ + ฟีเจอร์ครบ ติดต่อ LINE OA'
      : 'ทดลองใช้ฟรี เหลือ ' + days + ' วัน — ติดต่อต่ออายุ';

    // Insert as first child so it sits to the LEFT of Dashboard / Add Room
    if (target.firstChild) target.insertBefore(btn, target.firstChild);
    else target.appendChild(btn);

    btn.addEventListener('click', function () {
      // Don't preventDefault — let the LINE OA open in the new tab.
      // ALSO open the modal so user gets QR + slip instructions inline.
      setTimeout(_showRenewModal, 0);
    });
  }

  // ── Renew modal — PromptPay QR + bank info ──────────────────
  // Static asset path: assets/img/promptpay-qr.png (admin generates once).
  // Falls back to text instructions if image missing.
  function _showRenewModal() {
    const existing = document.getElementById('anvRenewOverlay');
    if (existing) { existing.remove(); return; }
    const overlay = document.createElement('div');
    overlay.id = 'anvRenewOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px';
    overlay.innerHTML =
      '<div style="background:#fff;border-radius:8px;max-width:440px;width:100%;padding:24px;font-family:inherit">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">' +
          '<div style="font-weight:700;font-size:18px;color:#0F4E49">ต่ออายุการใช้งาน</div>' +
          '<button type="button" id="anvRenewClose" style="background:none;border:none;font-size:22px;cursor:pointer;color:#666">×</button>' +
        '</div>' +
        '<div style="color:#444;font-size:14px;line-height:1.5;margin-bottom:14px">' +
          'ส่งสลิปการโอนเงินมาที่ <b>admin</b> เพื่อยืนยันการต่ออายุครับ' +
        '</div>' +
        '<div id="anvPromptPayArea" style="background:#F6F8F7;border:1px solid #E1E6E5;border-radius:6px;padding:14px;margin-bottom:12px;text-align:center">' +
          '<div style="font-size:13px;color:#666;margin-bottom:10px;text-align:left">PromptPay · สแกนเพื่อโอน</div>' +
          // 2026-05-28 — Static QR image; replaced at runtime by the dynamic
          // Opn/Omise charge QR when the user taps the auto-pay button below.
          '<img id="anvPromptPayQr" src="assets/img/promptpay-qr.png" alt="PromptPay QR" ' +
            'style="max-width:240px;width:100%;height:auto;border-radius:4px;background:#fff" ' +
            'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'block\'">' +
          '<div style="display:none;font-family:JetBrains Mono,monospace;font-size:14px;color:#7A5A00;background:#FBF6EC;padding:12px;border-radius:4px">' +
            'QR ยังไม่ได้อัปโหลด — ติดต่อแอดมินทาง LINE / Email เพื่อขอบัญชีโอน' +
          '</div>' +
          '<div style="font-size:12px;color:#888;margin-top:10px">หรือโอนผ่านธนาคารตามรายละเอียดที่แอดมินแจ้ง</div>' +
          '<button type="button" id="anvPromptPayDynBtn" style="margin-top:12px;width:100%;background:#176A61;color:#fff;border:none;border-radius:4px;padding:10px;font-size:13px;font-weight:700;cursor:pointer">📲 แสดง QR ระบุยอด ' + SOLO_PRICE_THB + ' บาท</button>' +
          '<button type="button" id="anvPromptPayAutoBtn" style="display:none;margin-top:8px;width:100%;background:#0F4E49;color:#fff;border:none;border-radius:4px;padding:10px;font-size:13px;font-weight:600;cursor:pointer">จ่ายผ่าน PromptPay (อัตโนมัติ)</button>' +
        '</div>' +
        '<div style="background:#FBF6EC;border:1px solid #EAD4AD;border-radius:6px;padding:12px;font-size:13px;color:#7A5A00;margin-bottom:10px">' +
          '<b>หลังโอนแล้ว:</b> ส่งสลิปพร้อมระบุ Organization ID:<br>' +
          '<code style="background:#fff;padding:2px 6px;border-radius:3px;font-family:JetBrains Mono,monospace">' +
          (state.organizationId || '(ยังไม่ระบุ)') + '</code>' +
        '</div>' +
        '<a href="' + _lineUrl('modal') + '" target="_blank" rel="noopener" ' +
          'style="display:flex;align-items:center;justify-content:center;gap:8px;' +
          'background:#06C755;color:#fff;border:none;border-radius:6px;padding:11px 16px;' +
          'font-size:14px;font-weight:600;text-decoration:none">' +
          '<span style="font-size:16px">💬</span>ส่งสลิป + คุยกับทีม → LINE OA' +
        '</a>' +
      '</div>';
    document.body.appendChild(overlay);
    const close = document.getElementById('anvRenewClose');
    if (close) close.addEventListener('click', function () { overlay.remove(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });

    // 2026-05-30 — Dynamic PromptPay QR (PRIMARY, free). Generates the QR with the
    // exact amount embedded; customer scans, transfers, sends slip via LINE OA.
    const dynBtn = document.getElementById('anvPromptPayDynBtn');
    if (dynBtn) dynBtn.addEventListener('click', async function () {
      const ppId = _promptPayId();
      const area = document.getElementById('anvPromptPayArea');
      if (!ppId) {
        alert('แอดมินยังไม่ได้ตั้งค่า PromptPay ID — ส่งสลิปทาง LINE OA ได้เลย');
        return;
      }
      dynBtn.disabled = true;
      dynBtn.textContent = 'กำลังสร้าง QR…';
      try {
        const qrImg = document.getElementById('anvPromptPayQr');
        if (qrImg) qrImg.style.display = 'none';
        if (qrImg && qrImg.nextElementSibling) qrImg.nextElementSibling.style.display = 'none';
        let holder = document.getElementById('anvPromptPayDynQr');
        if (!holder && area) {
          holder = document.createElement('div');
          holder.id = 'anvPromptPayDynQr';
          holder.style.cssText = 'display:flex;justify-content:center;margin:8px 0';
          area.insertBefore(holder, dynBtn);
        }
        if (root.PromptPayQR && holder) {
          await root.PromptPayQR.render(holder, ppId, SOLO_PRICE_THB);
          dynBtn.textContent = 'สแกนแล้วโอน ' + SOLO_PRICE_THB + ' บาท · ส่งสลิปทาง LINE';
        } else {
          throw new Error('PromptPayQR unavailable');
        }
      } catch (e) {
        console.error('[billing] dynamic QR failed:', e && e.message);
        dynBtn.disabled = false;
        dynBtn.textContent = '📲 แสดง QR ระบุยอด ' + SOLO_PRICE_THB + ' บาท';
        alert('สร้าง QR ไม่สำเร็จ — ส่งสลิปทาง LINE OA ได้เลย');
      }
    });

    // Omise auto-confirm path is shelved (QR-first decision). Reveal its button
    // only when the gateway is configured: window.ANV_OMISE_ENABLED = true.
    const omiseBtnGate = document.getElementById('anvPromptPayAutoBtn');
    if (omiseBtnGate && root.ANV_OMISE_ENABLED) omiseBtnGate.style.display = 'block';

    // 2026-05-30 (Phase 3a) — PromptPay auto-pay. Create a dynamic Omise charge,
    // swap in its QR, then auto-detect payment when the webhook flips the tenant
    // subscription to 'solo' (no reload needed). LINE-OA slip stays as fallback.
    const autoBtn = document.getElementById('anvPromptPayAutoBtn');
    if (autoBtn) autoBtn.addEventListener('click', async function () {
      autoBtn.disabled = true;
      autoBtn.textContent = 'กำลังสร้าง QR…';
      try {
        if (typeof firebase === 'undefined' || typeof firebase.functions !== 'function') {
          throw new Error('functions unavailable');
        }
        const createCharge = firebase.functions().httpsCallable('cloudFn_createPromptPayCharge');
        const res = await createCharge({ planId: 'solo_monthly' });
        const qrImage = res && res.data && res.data.qrImage;
        const qrImg = document.getElementById('anvPromptPayQr');
        if (qrImage && qrImg) {
          qrImg.src = qrImage;
          qrImg.style.display = 'block';
          if (qrImg.nextElementSibling) qrImg.nextElementSibling.style.display = 'none';
        }
        autoBtn.textContent = 'รอการชำระเงิน…';
        const orgId = _currentOrgId();
        const db = _getDb();
        if (orgId && db) {
          const unsub = db.collection('tenants').doc(orgId).onSnapshot(function (snap) {
            const data = (snap && snap.data()) || {};
            if (data.subscription === 'solo') {
              try { unsub(); } catch (_) {}
              const area = document.getElementById('anvPromptPayArea');
              if (area) area.innerHTML = '<div style="padding:20px;color:#0F4E49;font-weight:700;font-size:16px">✅ ต่ออายุสำเร็จ</div>';
              api.refresh();
            }
          }, function (err) { console.warn('[billing] promptpay onSnapshot:', err && err.message); });
        }
      } catch (e) {
        console.error('[billing] PromptPay auto-charge failed:', e && e.message);
        autoBtn.disabled = false;
        autoBtn.textContent = 'จ่ายผ่าน PromptPay (อัตโนมัติ)';
        alert('สร้าง QR ไม่สำเร็จ — กรุณาลองใหม่ หรือส่งสลิปทาง LINE OA');
      }
    });
  }

  // ── Public API ─────────────────────────────────────────────
  // 2026-05-28 — diagnose() helps when "watermark still shows" or
  // "wrong brand". Paste in DevTools console:
  //   await window.__anvBilling.diagnose()
  // Returns a single object showing every input the watermark/banner
  // decision depends on. If subscription === 'free' but you expect
  // paid: check the printed orgId, the lastError, and whether the
  // tenant doc actually has subscription field set.
  async function diagnose() {
    const user = (typeof firebase !== 'undefined' && firebase.auth)
      ? firebase.auth().currentUser : null;
    let tokenClaims = {};
    if (user) {
      try { tokenClaims = (await user.getIdTokenResult()).claims || {}; }
      catch (_) {}
    }
    return {
      timestamp: new Date().toISOString(),
      firebaseUser: user ? { uid: user.uid, email: user.email } : null,
      tokenClaims: {
        organizationId: tokenClaims.organizationId || '(empty)',
        role: tokenClaims.role || '(empty)',
        developer: tokenClaims.developer === true,
        expiresAt: tokenClaims.expiresAt || 0
      },
      anvAuthCache: window.__anvAuth ? {
        organizationId: window.__anvAuth.organizationId || '(empty)',
        role: window.__anvAuth.role || '(empty)'
      } : null,
      billingState: {
        subscription: state.subscription,
        expiresAt: state.expiresAt,
        daysRemaining: _daysRemaining(),
        organizationId: state.organizationId,
        isFree: _isFree(),
        loaded: state.loaded
      },
      lastError: window.__billingLastError || null,
      diagnosis:
        !state.organizationId
          ? 'organizationId claim is empty → treated as FREE / anonymous (watermark on). Sign out and sign in again if you have been approved into a tenant.'
        : state.subscription === EXPLICIT_FREE
          ? 'subscription explicitly set to "free" on tenants/' + state.organizationId + ' — watermark on, expiry banner per subscriptionExpiresAt.'
        : 'paid tier active (default for any tenant member without explicit "free" downgrade) — no watermark, no banner.'
    };
  }

  const api = {
    get subscription() { return state.subscription; },
    get expiresAt() { return state.expiresAt; },
    get organizationId() { return state.organizationId; },
    get loaded() { return state.loaded; },
    isFree: _isFree,
    daysRemaining: _daysRemaining,
    refresh: async function () { await _loadFromFirestore(); _renderBanner(); _renderUpgradeMenuButton(); return state; },
    diagnose: diagnose,
    showRenewModal: _showRenewModal,
    lineUrl: _lineUrl,
    ready: null // assigned below
  };

  // Boot sequence — wait for auth, load, render
  api.ready = (async function () {
    // 2026-05-28 — One-time purge of stale dev-impersonation keys
    // left over from BEFORE the sign-out-clears-them fix landed.
    // sessionStorage flag means: clear once per browser session, not
    // every page load (otherwise within-session impersonation breaks).
    // If a developer actually wants to impersonate, they re-set the
    // keys via the manager.html "view as tenant" UI inside the
    // session — that still works.
    try {
      const PURGE_FLAG = 'anv_dev_override_purged_v1';
      if (!sessionStorage.getItem(PURGE_FLAG)) {
        localStorage.removeItem('inspect_dev_active_org_id');
        localStorage.removeItem('inspect_dev_brand_org_id');
        sessionStorage.setItem(PURGE_FLAG, String(Date.now()));
      }
    } catch (_) { /* private-mode storage failure — non-fatal */ }

    // Wait for either auth-changed event OR a 1.5s timeout (signed-out path)
    await new Promise(function (resolve) {
      if (root.__anvAuth && root.__anvAuth.user) return resolve();
      let done = false;
      function go() { if (!done) { done = true; resolve(); } }
      window.addEventListener('anv:auth-changed', go, { once: true });
      setTimeout(go, 1500);
    });
    await _loadFromFirestore();
    function _mountAll() { _renderBanner(); _renderUpgradeMenuButton(); }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', _mountAll, { once: true });
    } else {
      _mountAll();
    }
  })();

  // Re-load + re-render on subsequent auth changes (e.g. dev impersonating another tenant)
  window.addEventListener('anv:auth-changed', function () {
    _loadFromFirestore().then(function () {
      _renderBanner();
      _renderUpgradeMenuButton();
    });
  });

  root.__anvBilling = api;
})(typeof window !== 'undefined' ? window : globalThis);
