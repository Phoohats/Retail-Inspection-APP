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

  const DEFAULT_SUB = 'free';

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

  async function _loadFromFirestore() {
    const db = _getDb();
    const orgId = _currentOrgId();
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
      // Permission denied for unauthenticated visitors is expected — keep defaults.
      console.warn('[billing] load failed (will use defaults):', e && e.message);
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

  function _isFree() {
    return state.subscription === 'free' || state.subscription === '';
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
    if (cta) cta.addEventListener('click', _showRenewModal);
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
        '<div style="background:#F6F8F7;border:1px solid #E1E6E5;border-radius:6px;padding:14px;margin-bottom:12px">' +
          '<div style="font-size:13px;color:#666;margin-bottom:6px">PromptPay</div>' +
          '<div style="font-family:JetBrains Mono,monospace;font-size:16px;color:#0F4E49;font-weight:600">รอแอดมินตั้งค่า QR</div>' +
          '<div style="font-size:12px;color:#888;margin-top:8px">หรือโอนผ่านธนาคารตามรายละเอียดที่แอดมินแจ้ง</div>' +
        '</div>' +
        '<div style="background:#FBF6EC;border:1px solid #EAD4AD;border-radius:6px;padding:12px;font-size:13px;color:#7A5A00">' +
          '<b>หลังโอนแล้ว:</b> ส่งสลิปทาง LINE / Email ของแอดมิน พร้อมระบุ Organization ID:<br>' +
          '<code style="background:#fff;padding:2px 6px;border-radius:3px;font-family:JetBrains Mono,monospace">' +
          (state.organizationId || '(ยังไม่ระบุ)') + '</code>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    const close = document.getElementById('anvRenewClose');
    if (close) close.addEventListener('click', function () { overlay.remove(); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
  }

  // ── Public API ─────────────────────────────────────────────
  const api = {
    get subscription() { return state.subscription; },
    get expiresAt() { return state.expiresAt; },
    get organizationId() { return state.organizationId; },
    get loaded() { return state.loaded; },
    isFree: _isFree,
    daysRemaining: _daysRemaining,
    refresh: async function () { await _loadFromFirestore(); _renderBanner(); return state; },
    ready: null // assigned below
  };

  // Boot sequence — wait for auth, load, render
  api.ready = (async function () {
    // Wait for either auth-changed event OR a 1.5s timeout (signed-out path)
    await new Promise(function (resolve) {
      if (root.__anvAuth && root.__anvAuth.user) return resolve();
      let done = false;
      function go() { if (!done) { done = true; resolve(); } }
      window.addEventListener('anv:auth-changed', go, { once: true });
      setTimeout(go, 1500);
    });
    await _loadFromFirestore();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', _renderBanner, { once: true });
    } else {
      _renderBanner();
    }
  })();

  // Re-load + re-render on subsequent auth changes (e.g. dev impersonating another tenant)
  window.addEventListener('anv:auth-changed', function () {
    _loadFromFirestore().then(_renderBanner);
  });

  root.__anvBilling = api;
})(typeof window !== 'undefined' ? window : globalThis);
