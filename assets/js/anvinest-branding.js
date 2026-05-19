/* ============================================================
   Anvinest Branding Loader — Round 4 · 2026-05-19
   Reads brand config from Firestore /config/branding (with
   localStorage fallback for offline + instant first paint) and
   applies it as CSS custom properties so the whole app re-skins
   instantly across every device.

   Storage layers (in order of precedence on read):
     1. Firestore /config/branding  ← canonical, real-time synced
     2. localStorage  anv_branding  ← offline cache + instant first paint
     3. Hard-coded DEFAULTS (Anvinest baseline)

   Write path:
     1. Optimistic local cache (localStorage) for instant feedback
     2. Async push to Firestore /config/branding
     3. onSnapshot listener picks up the write on every device and
        re-applies — same path as a remote admin's change.
   ============================================================ */

(function () {
  'use strict';

  const STORAGE_KEY = 'anv_branding';
  const COLLECTION  = 'config';
  const DOC_ID      = 'branding';

  // Defaults — Anvinest baseline. Used when nothing in cache or cloud
  // AND as a "Reset to defaults" target in the settings UI.
  const DEFAULTS = Object.freeze({
    companyNameEn: 'ANVINEST',
    companyNameTh: '',
    subtitle: 'Development Partners',
    appName: 'ระบบตรวจรับมอบห้อง · Retail Inspection',
    primary: '#176A61',
    secondary: '#0F4E49',
    gold: '#B88A44',
    logoDataUrl: '',
    updatedAt: null,
    updatedBy: ''
  });

  // Default logo SVG (Anvinest arch approximation) as data URL.
  const DEFAULT_LOGO_SVG = 'data:image/svg+xml;utf8,'
    + encodeURIComponent(
      '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">'
      + '<path d="M4 36 L20 18 L28 24 L36 18 L44 24 L60 36 L60 40 L4 40 Z" fill="#fff"/>'
      + '<rect x="28" y="32" width="8" height="8" fill="#fff"/></svg>'
    );

  // ── Firestore helpers ────────────────────────────────────────
  function _getDb() {
    if (typeof firebase === 'undefined') return null;
    if (!firebase.apps || !firebase.apps.length) return null;
    try { return firebase.firestore(); } catch (_) { return null; }
  }

  let _firestoreUnsub = null;

  // ── Read from localStorage (offline cache) ──────────────────
  function readBranding() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return Object.assign({}, DEFAULTS);
      const parsed = JSON.parse(raw);
      return Object.assign({}, DEFAULTS, parsed || {});
    } catch (e) {
      console.warn('[anv-branding] read failed:', e && e.message);
      return Object.assign({}, DEFAULTS);
    }
  }

  function _writeLocal(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
    catch (e) { console.warn('[anv-branding] local write failed:', e && e.message); }
  }

  // ── Write — optimistic local, async cloud ───────────────────
  // Returns the merged data immediately (with updatedAt set).
  // Cloud write happens in the background; failures are logged
  // but don't break the UI.
  function writeBranding(next) {
    const merged = Object.assign({}, readBranding(), next, {
      updatedAt: new Date().toISOString()
    });
    // 1) Optimistic local cache
    _writeLocal(merged);
    // 2) Async cloud push (best effort)
    const db = _getDb();
    if (db) {
      db.collection(COLLECTION).doc(DOC_ID).set(merged, { merge: true })
        .then(function () {
          // onSnapshot listener will re-fire with serverTimestamp resolved
        })
        .catch(function (e) {
          console.warn('[anv-branding] Firestore write failed (kept local):', e && e.message);
          if (typeof window !== 'undefined') {
            window.__lastBrandingError = {
              code: (e && e.code) || 'unknown',
              message: (e && e.message) || String(e),
              at: new Date().toISOString()
            };
          }
        });
    }
    // 3) Same-tab notify (also fires via onSnapshot for cross-device)
    try {
      window.dispatchEvent(new CustomEvent('anv:branding-changed', { detail: merged }));
    } catch (_) {}
    return merged;
  }

  // ── Reset — clears local AND deletes cloud doc ──────────────
  function resetBranding() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
    const db = _getDb();
    if (db) {
      db.collection(COLLECTION).doc(DOC_ID).delete()
        .catch(function (e) {
          console.warn('[anv-branding] Firestore delete failed:', e && e.message);
        });
    }
    return Object.assign({}, DEFAULTS);
  }

  // ── Apply branding to the live page ─────────────────────────
  function applyBranding(branding) {
    const b = branding || readBranding();
    const root = document.documentElement;

    if (b.primary)   root.style.setProperty('--anv-brand', b.primary);
    if (b.secondary) root.style.setProperty('--anv-brand-2', b.secondary);
    if (b.gold)      root.style.setProperty('--anv-gold', b.gold);
    if (b.primary) {
      root.style.setProperty('--anv-brand-soft', _hexAlpha(b.primary, 0.10));
      root.style.setProperty('--anv-brand-tint', _hexAlpha(b.primary, 0.06));
    }
    if (b.secondary) {
      root.style.setProperty('--anv-shadow-sm', '0 1px 3px ' + _hexAlpha(b.secondary, 0.06));
    }

    const logoUrl = b.logoDataUrl || DEFAULT_LOGO_SVG;
    _setRuntimeStylesheet(
      '.header-logo { background-image: url("' + logoUrl + '") !important; }'
      + '.anv-drawer-logo svg { display: ' + (b.logoDataUrl ? 'none' : 'block') + ' !important; }'
      + (b.logoDataUrl
          ? '.anv-drawer-logo::before { content: ""; display: block; width: 100%; height: 100%; '
            + 'background-image: url("' + logoUrl + '"); background-size: contain; '
            + 'background-position: center; background-repeat: no-repeat; }'
          : '')
    );

    const nameEl = document.querySelector('.anv-drawer-name');
    const subEl  = document.querySelector('.anv-drawer-sub');
    if (nameEl) nameEl.textContent = (b.companyNameEn || DEFAULTS.companyNameEn).toUpperCase();
    if (subEl)  subEl.textContent  = b.subtitle || DEFAULTS.subtitle;
  }

  function _setRuntimeStylesheet(css) {
    let el = document.getElementById('anv-runtime');
    if (!el) {
      el = document.createElement('style');
      el.id = 'anv-runtime';
      document.head.appendChild(el);
    }
    el.textContent = css;
  }

  function _hexAlpha(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // ── Firestore real-time sync ────────────────────────────────
  // Cancels any previous listener. Reads /config/branding once,
  // then subscribes to changes. Every snapshot:
  //   1. Replaces local cache (so next page boot is instant)
  //   2. Applies CSS variables + logo to the current DOM
  //   3. Notifies anything else listening via custom event
  function _setupFirestoreSync() {
    const db = _getDb();
    if (!db) {
      // Firestore not initialised — stay on localStorage-only path.
      // The DOMContentLoaded apply() already ran with whatever was cached.
      return;
    }
    if (_firestoreUnsub) { try { _firestoreUnsub(); } catch (_) {} }

    _firestoreUnsub = db.collection(COLLECTION).doc(DOC_ID).onSnapshot(
      function (snap) {
        if (!snap.exists) {
          // Cloud has no branding doc yet — that's fine, we keep
          // whatever is in local cache (or DEFAULTS).
          return;
        }
        const cloud = snap.data() || {};
        const merged = Object.assign({}, DEFAULTS, cloud);
        _writeLocal(merged);
        applyBranding(merged);
        try {
          window.dispatchEvent(new CustomEvent('anv:branding-changed', { detail: merged }));
        } catch (_) {}
      },
      function (err) {
        // Listener errors aren't fatal — local cache still applies.
        console.warn('[anv-branding] Firestore listener error:', err && err.message);
        if (typeof window !== 'undefined') {
          window.__lastBrandingError = {
            code: (err && err.code) || 'unknown',
            message: (err && err.message) || String(err),
            where: 'onSnapshot',
            at: new Date().toISOString()
          };
        }
      }
    );
  }

  // ── Bootstrap ───────────────────────────────────────────────
  // Order:
  //   1. Apply from local cache IMMEDIATELY (instant first paint
  //      — no network wait, no flash of unbranded content).
  //   2. Once DOM is ready, hook up the Firestore real-time
  //      listener which will overwrite local cache + re-apply
  //      if cloud has a newer value.
  function init() {
    applyBranding();
    _setupFirestoreSync();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Cross-tab sync
  window.addEventListener('storage', function (e) {
    if (e.key === STORAGE_KEY) applyBranding();
  });
  window.addEventListener('anv:branding-changed', function (e) {
    applyBranding(e.detail);
  });

  // Public API
  window.AnvBranding = {
    DEFAULTS: DEFAULTS,
    DEFAULT_LOGO_SVG: DEFAULT_LOGO_SVG,
    read: readBranding,
    write: writeBranding,
    reset: resetBranding,
    apply: applyBranding,
    // Round 4: expose so manager.html can show sync status if desired
    isCloudReady: function () { return _getDb() !== null; }
  };
})();
