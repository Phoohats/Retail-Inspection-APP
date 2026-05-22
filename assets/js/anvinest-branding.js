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

  // Default logo SVG — official Anvinest wordmark (267×81, aspect ~3.3:1).
  // Updated 2026-05-20 from the prior arch-mark approximation. Source:
  // assets/img/anvinest-logo.svg.
  // Fill is left as #04403D so the wordmark renders on light surfaces;
  // the .header-logo CSS gives it a white pill background.
  const DEFAULT_LOGO_SVG = 'data:image/svg+xml;utf8,'
    + encodeURIComponent(
      '<svg viewBox="0 0 267 81" xmlns="http://www.w3.org/2000/svg">'
      + '<path d="M24.3248 51.0184C24.3248 51.0184 26.6162 55.4524 27.909 58.0442H31.9285L21.7774 38.8091H20.8558L10.9863 58.0442H12.548L15.9019 51.0184H24.3376H24.3248ZM20.0365 42.6586L23.9536 50.2307H16.2219L20.0365 42.6586Z" fill="#04403D"/>'
      + '<path d="M65.5816 58.0442V38.8091H64.2631V52.9495L51.0783 38.8091H47.2124V58.0442H48.3389V40.791L64.6856 58.0442H65.5816Z" fill="#04403D"/>'
      + '<path d="M101.668 38.8091L93.6806 54.5503L85.1168 38.8091H81.3149L91.722 58.0442H93.0405L103.089 38.8091H101.668Z" fill="#04403D"/>'
      + '<path d="M122.546 38.8091H118.821V58.0442H122.546V38.8091Z" fill="#04403D"/>'
      + '<path d="M160.154 58.0442V38.8091H158.823V52.9495L145.638 38.8091H141.785V58.0442H142.912V40.791L159.246 58.0442H160.154Z" fill="#04403D"/>'
      + '<path d="M192.374 38.8091H178.216V58.0442H192.31V57.1675H181.98V48.3377H188.79V47.5119H181.98V39.6603H192.374V38.8091Z" fill="#04403D"/>'
      + '<path d="M213.445 57.9806C215.647 58.1839 217.503 57.8409 218.949 56.9642C220.383 56.0876 221.215 54.8679 221.433 53.3052C221.561 52.327 221.394 51.4249 220.959 50.5991C220.511 49.7733 219.884 49.1381 219.039 48.6299C218.22 48.1344 216.875 47.4483 215.019 46.5844C213.15 45.7205 211.832 44.9455 211.102 44.2721C210.424 43.6369 210.129 42.9 210.245 42.0869C210.309 41.4389 210.693 40.8545 211.384 40.2955C212.075 39.8 213.061 39.6095 214.328 39.7111C215.672 39.8254 216.837 40.3082 217.759 41.1721C217.976 41.3627 218.156 41.566 218.501 41.998L219.461 41.3754C218.501 40.359 217.746 39.8 216.978 39.5078C216.146 39.1775 215.237 38.9742 214.251 38.8853C212.485 38.7328 210.949 39.0504 209.694 39.8254C208.427 40.6131 207.723 41.6422 207.531 42.9762C207.403 43.8147 207.569 44.6533 208.004 45.441C208.414 46.2414 209.067 46.9274 209.963 47.4864C210.859 48.0582 212.203 48.7442 213.842 49.4684C215.8 50.345 217.08 51.0946 217.733 51.7553C218.386 52.3905 218.668 53.1782 218.552 54.0802C218.45 54.9442 217.912 55.7064 216.965 56.3544C215.954 57.015 214.687 57.2564 213.278 57.0786C211.013 56.7864 209.745 56.0495 207.761 53.8388L206.929 54.5757C208.388 56.3163 211.141 57.7392 213.432 57.9298L213.445 57.9806Z" fill="#04403D"/>'
      + '<path d="M256.469 38.8345H233.222V39.6603H243.079V58.0441H246.804V39.6603H256.469V38.8345Z" fill="#04403D"/>'
      + '<path d="M163.637 20.8572L190.16 2.90527H179.216L155.214 19.4977H153.576L129.74 2.90527H103.819L77.3081 20.8572H88.24L112.242 4.26469H113.66L137.728 20.8572H163.637Z" fill="#04403D"/>'
      + '</svg>'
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
      // 2026-05-20 v3: .header-logo no longer carries a runtime
      // background-image override — top-bar logo is now an inline
      // <svg> in the HTML markup with a fixed white fill, so any
      // attempt to paint a different logo via background-image would
      // double-stack on top of the inline glyph and recreate the
      // "low-contrast empty box" bug. Tenants who upload a custom
      // logo via Brand Settings still see it in (a) the sidebar
      // drawer pseudo-element below, and (b) the PDF report header.
      '.anv-drawer-logo svg { display: ' + (b.logoDataUrl ? 'none' : 'block') + ' !important; }'
      + (b.logoDataUrl
          ? '.anv-drawer-logo::before { content: ""; display: block; width: 100%; height: 100%; '
            + 'background-image: url("' + logoUrl + '"); background-size: contain; '
            + 'background-position: center; background-repeat: no-repeat; }'
          : '')
    );

    // .anv-drawer-name was removed from the markup 2026-05-20 (wordmark
    // already carries the company name). Keep the subEl lookup so
    // tenants who customise the tagline still see it in the drawer.
    const subEl = document.querySelector('.anv-drawer-sub');
    if (subEl) subEl.textContent = b.subtitle || DEFAULTS.subtitle;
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
    // 2026-05-22 — Wait for Firebase Auth to restore from IndexedDB
    // before attaching the listener. Setting up the listener pre-auth
    // produced "Missing or insufficient permissions" errors that
    // never recovered, because Firestore Listen RPCs don't re-auth
    // when the auth state changes after the channel is open.
    function _attachWhenAuthed() {
      try {
        if (typeof firebase === 'undefined' || !firebase.auth) {
          _setupFirestoreSync();
          return;
        }
        const auth = firebase.auth();
        let done = false;
        const unsub = auth.onAuthStateChanged(function () {
          if (done) return;
          done = true;
          try { unsub(); } catch (_) {}
          _setupFirestoreSync();
        });
        // Safety net
        setTimeout(function () {
          if (done) return;
          done = true;
          try { unsub(); } catch (_) {}
          _setupFirestoreSync();
        }, 3000);
      } catch (_) {
        _setupFirestoreSync();
      }
    }
    _attachWhenAuthed();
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
