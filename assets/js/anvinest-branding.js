/* ============================================================
   Anvinest Branding Loader — Round 3 · 2026-05-19
   Reads brand config from localStorage and applies it as CSS
   custom properties so the whole app re-skins instantly.

   In Round 4 the data source will swap to Firestore /config/branding
   with a real-time listener. The applyBranding() function below
   doesn't care where the data came from — single source of truth.

   Storage key:  anv_branding
   Schema:       { companyNameEn, companyNameTh, subtitle, appName,
                   primary, secondary, gold, logoDataUrl, updatedAt }
   ============================================================ */

(function () {
  'use strict';

  const STORAGE_KEY = 'anv_branding';

  // Defaults — Anvinest baseline. Used when no settings saved yet
  // AND as a "Reset to defaults" target in the settings UI.
  const DEFAULTS = Object.freeze({
    companyNameEn: 'ANVINEST',
    companyNameTh: '',
    subtitle: 'Development Partners',
    appName: 'ระบบตรวจรับมอบห้อง · Retail Inspection',
    primary: '#176A61',
    secondary: '#0F4E49',
    gold: '#B88A44',
    logoDataUrl: '',   // empty → use the default inline SVG mark
    updatedAt: null
  });

  // Default logo SVG (Anvinest arch approximation) as data URL.
  // Used when user hasn't uploaded a custom logo.
  const DEFAULT_LOGO_SVG = 'data:image/svg+xml;utf8,'
    + encodeURIComponent(
      '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">'
      + '<path d="M4 36 L20 18 L28 24 L36 18 L44 24 L60 36 L60 40 L4 40 Z" fill="#fff"/>'
      + '<rect x="28" y="32" width="8" height="8" fill="#fff"/></svg>'
    );

  // ── Read current branding from localStorage (with safe fallback) ──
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

  function writeBranding(next) {
    try {
      const data = Object.assign({}, readBranding(), next, {
        updatedAt: new Date().toISOString()
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      // Notify other tabs / pages
      try {
        window.dispatchEvent(new CustomEvent('anv:branding-changed', { detail: data }));
      } catch (_) { /* old browsers */ }
      return data;
    } catch (e) {
      console.warn('[anv-branding] write failed:', e && e.message);
      return null;
    }
  }

  function resetBranding() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
    return Object.assign({}, DEFAULTS);
  }

  // ── Apply branding to the live page ──
  // Sets CSS custom properties on :root + updates the inline header
  // logo's background-image via a runtime stylesheet rule + updates
  // text labels.
  function applyBranding(branding) {
    const b = branding || readBranding();
    const root = document.documentElement;

    // CSS variables — override what anvinest-theme.css declared
    if (b.primary)   root.style.setProperty('--anv-brand', b.primary);
    if (b.secondary) root.style.setProperty('--anv-brand-2', b.secondary);
    if (b.gold)      root.style.setProperty('--anv-gold', b.gold);
    // Soft / tint derivatives
    if (b.primary) {
      root.style.setProperty('--anv-brand-soft', _hexAlpha(b.primary, 0.10));
      root.style.setProperty('--anv-brand-tint', _hexAlpha(b.primary, 0.06));
    }

    // Update gradients used by .app-header (it uses the var, so this
    // is a no-op for the header background but we explicitly set
    // for any consumer reading raw vars)
    if (b.secondary) {
      // header shadow tint
      root.style.setProperty('--anv-shadow-sm', '0 1px 3px ' + _hexAlpha(b.secondary, 0.06));
    }

    // Logo — override the background-image on .header-logo via a
    // runtime stylesheet rule so all pages pick it up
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

    // Brand text in drawer
    const nameEl = document.querySelector('.anv-drawer-name');
    const subEl  = document.querySelector('.anv-drawer-sub');
    if (nameEl) nameEl.textContent = (b.companyNameEn || DEFAULTS.companyNameEn).toUpperCase();
    if (subEl)  subEl.textContent  = b.subtitle || DEFAULTS.subtitle;
  }

  // Single <style id="anv-runtime"> we keep updating
  function _setRuntimeStylesheet(css) {
    let el = document.getElementById('anv-runtime');
    if (!el) {
      el = document.createElement('style');
      el.id = 'anv-runtime';
      document.head.appendChild(el);
    }
    el.textContent = css;
  }

  // Convert "#176A61" + alpha → "rgba(23,106,97,0.10)" string
  function _hexAlpha(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // ── Apply on every page load ──
  function init() {
    applyBranding();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Listen for storage events from other tabs and from settings UI
  window.addEventListener('storage', function (e) {
    if (e.key === STORAGE_KEY) applyBranding();
  });
  window.addEventListener('anv:branding-changed', function (e) {
    applyBranding(e.detail);
  });

  // ── Public API ──
  window.AnvBranding = {
    DEFAULTS: DEFAULTS,
    DEFAULT_LOGO_SVG: DEFAULT_LOGO_SVG,
    read: readBranding,
    write: writeBranding,
    reset: resetBranding,
    apply: applyBranding
  };
})();
