/* ============================================================
   PiChang / Customer Branding Loader · white-label UI layer
   ------------------------------------------------------------
   Signed-out / unknown auth: show PiChang Inspect platform brand.
   Signed-in: load the customer's branding from tenant-scoped cache first,
   then Firestore /tenants/{orgId}/config/branding, so tenant logos
   override PiChang without leaking one customer's logo to another.
   ============================================================ */

(function () {
  'use strict';

  const STORAGE_KEY = 'anv_branding';
  const COLLECTION  = 'config';
  const DOC_ID      = 'branding';
  const DEV_ACTIVE_ORG_KEY = 'inspect_dev_active_org_id';
  const DEV_BRAND_ORG_KEY  = 'inspect_dev_brand_org_id';
  const TENANT_ORG_ALIASES = {
    org_anvinest_001: 'org_anvinest'
  };
  const TENANT_CANONICAL_ALIASES = {
    org_anvinest: ['org_anvinest_001']
  };

  const DEFAULT_LOGO_SVG_RAW = '<svg viewBox="0 0 520 160" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="PiChang Inspect by BuildFlow">'
    + '<defs><linearGradient id="teal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2C7D7B"/><stop offset="1" stop-color="#56A7A0"/></linearGradient><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#D4AF37"/><stop offset="1" stop-color="#F1CF63"/></linearGradient></defs>'
    + '<rect width="520" height="160" fill="none"/>'
    + '<g transform="translate(24 22)" fill="none" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M36 86 L36 54 L75 31 L75 6 L104 25 L104 104 L75 104 L75 53" stroke="#0D1D3D" stroke-width="10"/>'
    + '<path d="M104 30 L136 49 L136 105 L104 105" stroke="url(#teal)" stroke-width="10"/>'
    + '<path d="M18 102 L54 79 L92 110" stroke="#0D1D3D" stroke-width="10"/>'
    + '<path d="M98 94 L126 121 L178 61" stroke="url(#gold)" stroke-width="13"/>'
    + '<path d="M57 109 H68 M57 122 H68 M80 109 H91 M80 122 H91" stroke="#0D1D3D" stroke-width="5"/>'
    + '</g>'
    + '<g font-family="Inter, Arial, sans-serif"><text x="225" y="70" font-size="54" font-weight="800" fill="#0D1D3D" letter-spacing="-1">PiChang</text><text x="225" y="116" font-size="42" font-weight="400" fill="#2C7D7B" letter-spacing="12">Inspect</text><line x1="227" y1="137" x2="300" y2="137" stroke="#D4AF37" stroke-width="2"/><text x="314" y="143" font-size="20" font-weight="500" fill="#0D1D3D">by BuildFlow</text><line x1="448" y1="137" x2="492" y2="137" stroke="#D4AF37" stroke-width="2"/></g>'
    + '</svg>';
  const DEFAULT_LOGO_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent(DEFAULT_LOGO_SVG_RAW);

  const TENANT_DEFAULT_BRANDS = Object.freeze({
    org_anvinest: Object.freeze({
      companyNameEn: 'Anvinest Co.,Ltd.',
      companyNameTh: 'Anvinest Co.,Ltd.',
      subtitle: 'Development Partners',
      reportTitle: 'Inspection Report',
      footerText: '{companyNameEn} - {subtitle}',
      emailFooterHtml: '<p style="margin:0;color:#64748b;font-size:12px">{companyNameEn} - {subtitle}</p>',
      appName: 'ANVINEST',
      primary: '#176A61',
      secondary: '#04403D',
      gold: '#B88A44',
      logoDataUrl: 'assets/img/anvinest-logo.svg'
    })
  });
  const DEFAULTS = Object.freeze({
    companyNameEn: 'PiChang Inspect',
    companyNameTh: 'พี่ช่าง Inspect',
    subtitle: 'by BuildFlow',
    reportTitle: 'Inspection Report',
    footerText: '{companyNameEn} · {subtitle}',
    emailFooterHtml: '<p style="margin:0;color:#64748b;font-size:12px">{companyNameEn} · {subtitle}</p>',
    appName: 'พี่ช่าง Inspect · Retail Inspection',
    primary: '#2C7D7B',
    secondary: '#0D1D3D',
    gold: '#D4AF37',
    logoDataUrl: 'data:image/png;base64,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',
    promptPayId: '',
    updatedAt: null,
    updatedBy: ''
  });

  let _firestoreUnsub = null;
  let _signedIn = false;
  let _authSettled = false;
  let _syncVersion = 0;

  function _getDb() {
    if (typeof firebase === 'undefined') return null;
    if (!firebase.apps || !firebase.apps.length) return null;
    try { return firebase.firestore(); } catch (_) { return null; }
  }

  function _hasSignedInUser() {
    if (_signedIn) return true;
    try {
      if (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) return true;
    } catch (_) {}
    return !!(window.__anvAuth && window.__anvAuth.user);
  }

  function _isDeveloperUser() {
    const authCache = window.__anvAuth || {};
    const claims = window.__anvAuthClaims || {};
    return authCache.developer === true
      || claims.developer === true
      || authCache.role === 'developer'
      || claims.role === 'developer'
      || authCache.organizationId === 'org_builtflow'
      || claims.organizationId === 'org_builtflow';
  }

  function _canonicalOrgId(orgId) {
    const clean = String(orgId || '').trim();
    return TENANT_ORG_ALIASES[clean.toLowerCase()] || clean;
  }

  function _aliasOrgIds(orgId) {
    return TENANT_CANONICAL_ALIASES[_canonicalOrgId(orgId)] || [];
  }

  function _currentOrgId() {
    try {
      if (_isDeveloperUser()) {
        const active = localStorage.getItem(DEV_ACTIVE_ORG_KEY) || '';
        if (/^org_[a-z0-9_-]{2,32}$/.test(active)) return _canonicalOrgId(active);
      }
      const authCache = window.__anvAuth || {};
      if (authCache.organizationId) return _canonicalOrgId(authCache.organizationId);
      return _canonicalOrgId(localStorage.getItem('inspect_current_org_id') || '');
    } catch (_) {
      return '';
    }
  }

  function _brandingOrgId() {
    try {
      if (_isDeveloperUser()) {
        const brandOrg = localStorage.getItem(DEV_BRAND_ORG_KEY) || '';
        if (/^org_[a-z0-9_-]{2,32}$/.test(brandOrg)) return _canonicalOrgId(brandOrg);
      }
    } catch (_) {}
    return _currentOrgId();
  }

  function _storageKey(orgId) {
    return STORAGE_KEY + ':' + (orgId || 'platform');
  }

  function _brandingDocRef(orgOverride) {
    const db = _getDb();
    if (!db) return null;
    const orgId = orgOverride || _brandingOrgId();
    if (orgId) {
      return db.collection('tenants').doc(orgId).collection(COLLECTION).doc(DOC_ID);
    }
    return db.collection(COLLECTION).doc(DOC_ID);
  }

  function _canUseLegacyAnvinestBrand(orgId) {
    return orgId === 'org_anvinest';
  }

  function _platformBrand() {
    return Object.assign({}, DEFAULTS, { organizationId: '', tenantDefault: false, brandSource: 'platform' });
  }

  function _titleCaseTenant(orgId) {
    const raw = String(orgId || '').replace(/^org_/, '').replace(/[_-]+/g, ' ').trim();
    return raw.replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }) || DEFAULTS.companyNameEn;
  }

  function _tenantDefaultBrand(orgOverride) {
    const orgId = _canonicalOrgId(orgOverride || _brandingOrgId());
    if (!orgId) return _platformBrand();
    const known = TENANT_DEFAULT_BRANDS[orgId] || null;
    if (known) {
      return Object.assign({}, DEFAULTS, known, {
        organizationId: orgId,
        tenantDefault: true,
        brandSource: 'tenant-default'
      });
    }
    // Unknown/new tenants intentionally use the PiChang platform brand until
    // their admin saves a tenant template. This avoids a half-branded or blank UI.
    return Object.assign({}, _platformBrand(), {
      organizationId: orgId,
      tenantDefault: false,
      brandSource: 'platform-default-unconfigured-tenant'
    });
  }

  function _formatHeaderSubtitle(branding) {
    const b = branding || {};
    const appName = String(b.appName || b.companyNameEn || DEFAULTS.companyNameEn).trim();
    const subtitle = String(b.subtitle || '').trim();
    if (!subtitle) return appName.toUpperCase();
    return (appName + ' - ' + subtitle).toUpperCase();
  }

  function readBranding(options) {
    const opts = options || {};
    if (!_hasSignedInUser() && !opts.allowSignedOutCache) {
      return _platformBrand();
    }
    try {
      const orgId = _brandingOrgId();
      let raw = localStorage.getItem(_storageKey(orgId));
      if (!raw) {
        const aliases = _aliasOrgIds(orgId);
        for (let i = 0; i < aliases.length && !raw; i++) {
          raw = localStorage.getItem(_storageKey(aliases[i]));
        }
      }
      if (!raw && _canUseLegacyAnvinestBrand(orgId)) {
        raw = localStorage.getItem(STORAGE_KEY);
      }
      if (!raw) return _tenantDefaultBrand(orgId);
      const parsed = JSON.parse(raw);
      return Object.assign({}, DEFAULTS, parsed || {});
    } catch (e) {
      console.warn('[anv-branding] read failed:', e && e.message);
      return _tenantDefaultBrand(_brandingOrgId());
    }
  }

  function _writeLocal(data, orgOverride) {
    try {
      const orgId = orgOverride || _brandingOrgId();
      localStorage.setItem(_storageKey(orgId), JSON.stringify(data));
      if (!orgId) localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    }
    catch (e) { console.warn('[anv-branding] local write failed:', e && e.message); }
  }

  function writeBranding(next) {
    const merged = Object.assign({}, readBranding({ allowSignedOutCache: true }), next, {
      updatedAt: new Date().toISOString()
    });
    _writeLocal(merged);
    const ref = _brandingDocRef();
    if (ref) {
      ref.set(Object.assign({}, merged, { organizationId: _brandingOrgId() || null }), { merge: true })
        .catch(function (e) {
          console.warn('[anv-branding] Firestore write failed (kept local):', e && e.message);
          window.__lastBrandingError = {
            code: (e && e.code) || 'unknown',
            message: (e && e.message) || String(e),
            at: new Date().toISOString()
          };
        });
    }
    try { window.dispatchEvent(new CustomEvent('anv:branding-changed', { detail: merged })); } catch (_) {}
    return merged;
  }

  function resetBranding() {
    try { localStorage.removeItem(_storageKey(_brandingOrgId())); } catch (_) {}
    const ref = _brandingDocRef();
    if (ref) {
      ref.delete()
        .catch(function (e) { console.warn('[anv-branding] Firestore delete failed:', e && e.message); });
    }
    const fallback = _platformBrand();
    applyBranding(fallback);
    return fallback;
  }

  function applyBranding(branding) {
    const b = branding || readBranding();
    const root = document.documentElement;
    try {
      window.__lastBrandingApplied = {
        organizationId: _brandingOrgId() || '',
        companyNameEn: b.companyNameEn || '',
        logo: b.logoDataUrl ? 'custom' : 'platform',
        brandSource: b.brandSource || (b.tenantDefault ? 'tenant-default' : 'cloud-or-cache'),
        at: new Date().toISOString()
      };
    } catch (_) {}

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

    try {
      root.setAttribute('data-brand-org', b.organizationId || _brandingOrgId() || 'platform');
      root.setAttribute('data-brand-name', b.companyNameEn || DEFAULTS.companyNameEn);
      root.setAttribute('data-brand-source', b.brandSource || (b.tenantDefault ? 'tenant-default' : 'cloud-or-cache'));
    } catch (_) {}

    const headerSubtitle = _formatHeaderSubtitle(b);
    document.querySelectorAll('.header-title p').forEach(function (el) {
      el.textContent = headerSubtitle;
    });
    document.querySelectorAll('[data-brand-field="companyName"]').forEach(function (el) {
      el.textContent = b.companyNameEn || DEFAULTS.companyNameEn;
    });
    document.querySelectorAll('[data-brand-field="subtitle"]').forEach(function (el) {
      el.textContent = b.subtitle || DEFAULTS.subtitle;
    });
    if (document.title && b.appName && document.title.indexOf('PiChang Inspect') !== -1) {
      document.title = document.title.replace('PiChang Inspect', b.appName);
    }

    const logoUrl = b.logoDataUrl || DEFAULT_LOGO_SVG;
    const logoCss = _cssUrl(logoUrl);
    _setRuntimeStylesheet(
      '.header-logo { width: 148px !important; height: 44px !important; min-width: 118px !important; '
      + 'background: #fff ' + logoCss + ' center / calc(100% - 16px) auto no-repeat !important; '
      + 'border-radius: 12px !important; box-shadow: 0 8px 22px rgba(13,29,61,.18) !important; '
      + 'border: 1px solid rgba(255,255,255,.42) !important; overflow: hidden !important; }'
      + '.header-logo > svg { display: none !important; }'
      + '@media (max-width: 480px) { .header-logo { width: 124px !important; height: 38px !important; } }'
      + '.anv-drawer-logo { width: 200px !important; max-width: calc(100% - 4px) !important; height: 62px !important; '
      + 'background: #fff ' + logoCss + ' center / calc(100% - 22px) auto no-repeat !important; '
      + 'border-radius: 13px !important; box-shadow: 0 12px 28px rgba(0,0,0,.20) !important; }'
      + '.anv-drawer-logo svg, .anv-drawer-logo::before { display: none !important; }'
      + '.anv-drawer-head .anv-drawer-sub { display: none !important; }'
    );

    const subEl = document.querySelector('.anv-drawer-sub');
    if (subEl) subEl.textContent = b.subtitle || DEFAULTS.subtitle;
  }

  function _cssUrl(url) {
    return 'url("' + String(url || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '")';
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

  function _stopFirestoreSync() {
    _syncVersion += 1;
    if (_firestoreUnsub) {
      try { _firestoreUnsub(); } catch (_) {}
      _firestoreUnsub = null;
    }
  }

  function _readLegacyBrandingFromCloud(orgOverride) {
    const db = _getDb();
    const orgId = orgOverride || _brandingOrgId();
    if (!db || !_canUseLegacyAnvinestBrand(orgId)) return Promise.resolve(null);
    return db.collection(COLLECTION).doc(DOC_ID).get()
      .then(function (snap) { return snap.exists ? snap.data() || null : null; })
      .catch(function () { return null; });
  }

  function _readAliasBrandingFromCloud(orgOverride) {
    const db = _getDb();
    const orgId = orgOverride || _brandingOrgId();
    const aliases = _aliasOrgIds(orgId);
    if (!db || !aliases.length) return Promise.resolve(null);
    let chain = Promise.resolve(null);
    aliases.forEach(function (aliasOrgId) {
      chain = chain.then(function (found) {
        if (found) return found;
        return db.collection('tenants').doc(aliasOrgId).collection(COLLECTION).doc(DOC_ID).get()
          .then(function (snap) { return snap.exists ? snap.data() || null : null; })
          .catch(function () { return null; });
      });
    });
    return chain;
  }

  function _setupFirestoreSync() {
    const orgAtSubscribe = _brandingOrgId();
    const ref = _brandingDocRef(orgAtSubscribe);
    if (!ref || !_hasSignedInUser()) return;
    _stopFirestoreSync();
    const version = ++_syncVersion;
    function stillCurrent() {
      return version === _syncVersion && orgAtSubscribe === _brandingOrgId();
    }

    _firestoreUnsub = ref.onSnapshot(
      function (snap) {
        if (!stillCurrent()) return;
        if (!snap.exists) {
          _readAliasBrandingFromCloud(orgAtSubscribe).then(function (aliasBrand) {
            return aliasBrand || _readLegacyBrandingFromCloud(orgAtSubscribe);
          }).then(function (fallbackBrand) {
            if (!stillCurrent()) return;
            const baseFallback = _tenantDefaultBrand(orgAtSubscribe);
            const fallback = fallbackBrand ? Object.assign({}, baseFallback, fallbackBrand, { organizationId: orgAtSubscribe, brandSource: 'cloud-fallback' }) : baseFallback;
            _writeLocal(fallback, orgAtSubscribe);
            applyBranding(fallback);
            try { window.dispatchEvent(new CustomEvent('anv:branding-changed', { detail: fallback })); } catch (_) {}
          });
          return;
        }
        const cloud = snap.data() || {};
        if (!stillCurrent()) return;
        const merged = Object.assign({}, _tenantDefaultBrand(orgAtSubscribe), cloud, { brandSource: 'cloud' });
        _writeLocal(merged, orgAtSubscribe);
        applyBranding(merged);
        try { window.dispatchEvent(new CustomEvent('anv:branding-changed', { detail: merged })); } catch (_) {}
      },
      function (err) {
        if (!stillCurrent()) return;
        console.warn('[anv-branding] Firestore listener error:', err && err.message);
        window.__lastBrandingError = {
          code: (err && err.code) || 'unknown',
          message: (err && err.message) || String(err),
          where: 'onSnapshot',
          at: new Date().toISOString()
        };
      }
    );
  }

  function init() {
    // If this device already knows the tenant, start from that tenant cache.
    // Otherwise use the neutral PiChang platform brand until auth resolves.
    const initialOrg = _brandingOrgId();
    applyBranding(initialOrg ? readBranding({ allowSignedOutCache: true }) : _platformBrand());

    function onAuthResolved(user) {
      _authSettled = true;
      _signedIn = !!user;
      if (!_signedIn) {
        _stopFirestoreSync();
        applyBranding(_platformBrand());
        return;
      }
      applyBranding(readBranding({ allowSignedOutCache: true }));
      _setupFirestoreSync();
      _loadPlatformPromptPay();   // refresh platform billing PromptPay cache
    }

    try {
      if (typeof firebase !== 'undefined' && firebase.auth) {
        firebase.auth().onAuthStateChanged(onAuthResolved);
      } else {
        onAuthResolved(null);
      }
    } catch (_) {
      onAuthResolved(null);
    }

    setTimeout(function () {
      if (!_authSettled) onAuthResolved(null);
    }, 3000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.addEventListener('storage', function (e) {
    if (e.key === STORAGE_KEY || e.key === _storageKey(_brandingOrgId()) || e.key === DEV_ACTIVE_ORG_KEY || e.key === DEV_BRAND_ORG_KEY) {
      if (e.key === DEV_ACTIVE_ORG_KEY || e.key === DEV_BRAND_ORG_KEY) {
        applyBranding(readBranding({ allowSignedOutCache: true }));
        _setupFirestoreSync();
      } else {
        applyBranding(readBranding());
      }
    }
  });
  window.addEventListener('anv:auth-changed', function (e) {
    _authSettled = true;
    _signedIn = !!(e && e.detail && e.detail.user);
    try { window.__anvAuthClaims = (e && e.detail && e.detail.claims) || window.__anvAuthClaims || {}; } catch (_) {}
    if (!_signedIn) {
      _stopFirestoreSync();
      applyBranding(_platformBrand());
      return;
    }
    applyBranding(readBranding({ allowSignedOutCache: true }));
    _setupFirestoreSync();
  });
  window.addEventListener('anv:branding-changed', function (e) {
    if (_hasSignedInUser()) applyBranding(e.detail);
  });

  function templateContext(branding, extras) {
    const b = Object.assign({}, DEFAULTS, branding || {});
    return Object.assign({
      companyNameEn: b.companyNameEn || '',
      companyNameTh: b.companyNameTh || '',
      subtitle: b.subtitle || '',
      appName: b.appName || '',
      reportTitle: b.reportTitle || 'Inspection Report',
      organizationId: _brandingOrgId() || '',
      activeOrganizationId: _currentOrgId() || '',
      generatedAt: new Date().toISOString()
    }, extras || {});
  }

  function renderTemplate(template, context) {
    const source = String(template == null ? '' : template);
    const ctx = context || templateContext(readBranding({ allowSignedOutCache: true }));
    return source.replace(/\{([a-zA-Z0-9_.-]+)\}/g, function (_, key) {
      const value = Object.prototype.hasOwnProperty.call(ctx, key) ? ctx[key] : '';
      return value == null ? '' : String(value);
    });
  }

  // ── Platform billing PromptPay (2026-06-07) ─────────────────
  // The SUBSCRIPTION-billing PromptPay (customers pay BuildFlow) is a single
  // PLATFORM account, NOT a tenant field. It lives in the legacy GLOBAL
  // /config/branding doc — readable by any authed user (so the renewal QR can
  // render) but writable ONLY by a developer (firestore.rules:/config write =
  // isDeveloper). anvinest-billing.js reads it via platformPromptPayId().
  const PLATFORM_PP_KEY = 'anv_platform_promptpay';
  function _platformPromptPayId() {
    try { return localStorage.getItem(PLATFORM_PP_KEY) || ''; } catch (_) { return ''; }
  }
  function _loadPlatformPromptPay() {
    const db = _getDb();
    if (!db) return;
    db.collection(COLLECTION).doc(DOC_ID).get()      // GLOBAL /config/branding
      .then(function (snap) {
        const v = (snap.exists ? (snap.data() || {}).promptPayId : '') || '';
        try { localStorage.setItem(PLATFORM_PP_KEY, String(v)); } catch (_) {}
      })
      .catch(function () {});
  }
  // Developer-only (rule-enforced). Writes the platform billing PromptPay to the
  // global doc + refreshes the local cache. Digits only, <=15 chars.
  function setPlatformPromptPay(id) {
    const db = _getDb();
    if (!db) return Promise.reject(new Error('no-db'));
    const clean = String(id || '').replace(/[^0-9]/g, '').slice(0, 15);
    return db.collection(COLLECTION).doc(DOC_ID)
      .set({ promptPayId: clean }, { merge: true })
      .then(function () { try { localStorage.setItem(PLATFORM_PP_KEY, clean); } catch (_) {} return clean; });
  }

  window.AnvBranding = {
    DEFAULTS: DEFAULTS,
    DEFAULT_LOGO_SVG: DEFAULT_LOGO_SVG,
    tenantDefaultBrand: _tenantDefaultBrand,
    read: readBranding,
    write: writeBranding,
    reset: resetBranding,
    apply: applyBranding,
    isCloudReady: function () { return _getDb() !== null && _hasSignedInUser() && !!_currentOrgId(); },
    currentOrgId: _currentOrgId,
    brandingOrgId: _brandingOrgId,
    platformPromptPayId: _platformPromptPayId,
    setPlatformPromptPay: setPlatformPromptPay,
    templateContext: templateContext,
    renderTemplate: renderTemplate
  };
})();
