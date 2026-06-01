/* eslint-disable */
// ============================================================
// anvinest-tenant-switcher.js (2026-05-28, Option B)
//
// Developer-only dropdown in the header. Lets phoohats(developer)
// preview the app as any tenant — both brand AND data — to test
// templates before approving a new customer for go-live.
//
// Visibility: only for users whose claim has developer: true OR
// role: 'developer' OR organizationId: 'org_builtflow'.
//
// Storage keys (shared with manager.html's existing impersonation UI):
//   inspect_dev_active_org_id — drives Firestore query org filter
//   inspect_dev_brand_org_id  — drives branding loader org filter
// Both are CLEARED on sign-out by anvinest-auth.js (within-session only).
//
// UI: pill button "👁 <view> ▾" prepended into .header-right.
//   Click → dropdown lists Platform view + every tenant from
//   cloudFn_listTenants. Pick → write keys + reload page so brand
//   and data both refresh cleanly.
// ============================================================

(function (root) {
  'use strict';

  const DEV_ACTIVE_KEY = 'inspect_dev_active_org_id';
  const DEV_BRAND_KEY  = 'inspect_dev_brand_org_id';

  let _tenantCache = null;
  let _isOpen = false;

  function _isDeveloper() {
    const a = root.__anvAuth || {};
    return a.developer === true
      || a.role === 'developer'
      || a.organizationId === 'org_builtflow';
  }

  function _currentView() {
    try { return localStorage.getItem(DEV_ACTIVE_KEY) || ''; }
    catch (_) { return ''; }
  }

  function _setView(orgId) {
    try {
      if (!orgId) {
        localStorage.removeItem(DEV_ACTIVE_KEY);
        localStorage.removeItem(DEV_BRAND_KEY);
      } else {
        localStorage.setItem(DEV_ACTIVE_KEY, orgId);
        localStorage.setItem(DEV_BRAND_KEY, orgId);
      }
    } catch (_) {}
    location.reload();
  }

  async function _loadTenants() {
    if (_tenantCache) return _tenantCache;
    try {
      if (typeof firebase === 'undefined' || !firebase.functions) return [];
      const fn = firebase.functions().httpsCallable('cloudFn_listTenants');
      const res = await fn({});
      const list = (res && res.data && res.data.tenants) || [];
      _tenantCache = list.slice().sort(function (a, b) {
        return String(a.name || a.orgId).localeCompare(String(b.name || b.orgId), 'th');
      });
      return _tenantCache;
    } catch (e) {
      console.warn('[tenant-switcher] listTenants failed:', e && e.message);
      return [];
    }
  }

  function _displayLabel() {
    const current = _currentView();
    if (!current) return 'Platform';
    if (_tenantCache) {
      const t = _tenantCache.find(function (x) { return x.orgId === current; });
      if (t) return t.name || t.orgId;
    }
    return current.replace(/^org_/, '');
  }

  function _renderButton() {
    // Always tear down + re-render so style stays in sync with localStorage
    const existing = document.getElementById('anvTenantSwitcher');
    if (existing) existing.remove();
    _closeDropdown();

    if (!_isDeveloper()) return;

    const headerRight = document.querySelector('.header-right');
    if (!headerRight) return;

    const impersonating = !!_currentView();
    const wrapper = document.createElement('div');
    wrapper.id = 'anvTenantSwitcher';
    wrapper.style.cssText = 'position:relative;display:inline-flex;align-items:center;margin-right:6px';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm anv-ts-btn';
    btn.style.cssText = impersonating
      ? 'background:#FFF8E1;border:1px solid #F0DCA0;color:#7A5A00;font-weight:600;padding:6px 12px;display:inline-flex;align-items:center;gap:4px;font-size:13px'
      : 'background:rgba(255,255,255,0.15);border:1px solid rgba(255,255,255,0.3);color:#fff;font-weight:500;padding:6px 12px;display:inline-flex;align-items:center;gap:4px;font-size:13px';
    btn.innerHTML = '<span>' + (impersonating ? '👁' : '🌐') + '</span>' +
                    '<span>' + _esc(_displayLabel()) + '</span>' +
                    '<span style="font-size:10px;opacity:0.7">▾</span>';
    btn.title = impersonating
      ? 'Currently viewing as another tenant — click to switch back'
      : 'Switch tenant view (developer)';
    btn.onclick = function (e) {
      e.preventDefault();
      e.stopPropagation();
      _toggleDropdown();
    };
    wrapper.appendChild(btn);
    headerRight.insertBefore(wrapper, headerRight.firstChild);
  }

  async function _toggleDropdown() {
    if (_isOpen) { _closeDropdown(); return; }
    _isOpen = true;

    const dropdown = document.createElement('div');
    dropdown.id = 'anvTenantDropdown';
    dropdown.style.cssText = [
      'position:fixed', 'z-index:9999',
      'background:#fff', 'border:1px solid #E1E6E5',
      'border-radius:6px', 'box-shadow:0 8px 24px rgba(0,0,0,0.15)',
      'min-width:0', 'max-width:calc(100vw - 16px)', 'overflow-y:auto',
      'box-sizing:border-box', 'padding:6px 0', 'font-family:inherit', 'font-size:13.5px'
    ].join(';');

    dropdown.innerHTML =
      '<div style="padding:10px 14px;color:#666;font-size:11.5px;letter-spacing:0.5px;text-transform:uppercase;font-weight:600">' +
        'Tenant View · Developer' +
      '</div>' +
      _itemHtml('', '🌐', 'Platform view', 'ดูในมุมมองของตัวเอง — ไม่ impersonate', !_currentView()) +
      '<div style="height:1px;background:#E1E6E5;margin:6px 0"></div>' +
      '<div id="anvTSList" style="padding:0">' +
        '<div style="padding:14px;color:#888;text-align:center;font-size:12.5px">กำลังโหลด...</div>' +
      '</div>';

    document.body.appendChild(dropdown);

    // Position below button, clamped to the mobile viewport.
    const btn = document.querySelector('.anv-ts-btn');
    if (btn) {
      const r = btn.getBoundingClientRect();
      const vw = Math.max(320, window.innerWidth || document.documentElement.clientWidth || 360);
      const vh = Math.max(320, window.innerHeight || document.documentElement.clientHeight || 640);
      const width = Math.min(360, Math.max(260, vw - 16));
      const left = Math.min(Math.max(8, r.left), Math.max(8, vw - width - 8));
      dropdown.style.top = (r.bottom + 6) + 'px';
      dropdown.style.left = left + 'px';
      dropdown.style.right = 'auto';
      dropdown.style.width = width + 'px';
      dropdown.style.maxHeight = Math.max(220, vh - r.bottom - 18) + 'px';
    }

    // Wire Platform-view click
    dropdown.querySelector('[data-org=""]').onclick = function () { _setView(''); };

    // Async load + populate tenant list
    const tenants = await _loadTenants();
    const list = dropdown.querySelector('#anvTSList');
    if (!list) return; // dropdown already closed
    if (!tenants.length) {
      list.innerHTML = '<div style="padding:14px;color:#999;text-align:center;font-size:12.5px">ไม่มี tenant — ตรวจสอบสิทธิ์ developer</div>';
    } else {
      const current = _currentView();
      list.innerHTML = tenants.map(function (t) {
        return _itemHtml(t.orgId, '🏢', t.name || t.orgId, t.orgId + (t.package ? ' · ' + t.package : ''), t.orgId === current);
      }).join('');
      list.querySelectorAll('[data-org]').forEach(function (el) {
        el.onclick = function () { _setView(el.getAttribute('data-org')); };
      });
    }

    // Re-render the Platform-view button hover binding (innerHTML was rebuilt above only for list, but the Platform item is outside it — still bound from earlier query)

    // Close on outside click
    setTimeout(function () {
      document.addEventListener('click', _onDocClick);
    }, 0);
    window.addEventListener('resize', _closeDropdown, { once: true });
    window.addEventListener('scroll', _closeDropdown, { once: true, capture: true });
  }

  function _onDocClick(e) {
    const dropdown = document.getElementById('anvTenantDropdown');
    const wrapper = document.getElementById('anvTenantSwitcher');
    if (dropdown && !dropdown.contains(e.target) && wrapper && !wrapper.contains(e.target)) {
      _closeDropdown();
    }
  }

  function _closeDropdown() {
    _isOpen = false;
    const dropdown = document.getElementById('anvTenantDropdown');
    if (dropdown) dropdown.remove();
    document.removeEventListener('click', _onDocClick);
  }

  function _itemHtml(orgId, icon, title, sub, current) {
    return '<div data-org="' + _esc(orgId) + '" class="anv-ts-item"' +
           ' style="padding:10px 14px;cursor:pointer;display:flex;gap:10px;align-items:center;' +
           (current ? 'background:rgba(15,78,73,0.08);' : '') +
           '"' +
           ' onmouseenter="this.style.background=\'rgba(15,78,73,0.10)\'"' +
           ' onmouseleave="this.style.background=\'' + (current ? 'rgba(15,78,73,0.08)' : 'transparent') + '\'">' +
             '<div style="font-size:18px;line-height:1">' + icon + '</div>' +
             '<div style="flex:1;min-width:0">' +
               '<div style="font-weight:600;color:#0F4E49;overflow-wrap:anywhere">' +
                 (current ? '✓ ' : '') + _esc(title) +
               '</div>' +
               '<div style="font-size:11.5px;color:#888;font-family:monospace;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%">' + _esc(sub) + '</div>' +
             '</div>' +
           '</div>';
  }

  function _esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function _init() {
    if (root.__anvAuth && root.__anvAuth.user) _renderButton();
    window.addEventListener('anv:auth-changed', _renderButton);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _init);
  } else {
    _init();
  }

  // Public for debugging / programmatic use
  root.__anvTenantSwitcher = {
    refresh: _renderButton,
    setView: _setView,
    currentView: _currentView,
    isDeveloper: _isDeveloper,
    listTenants: _loadTenants
  };
})(typeof window !== 'undefined' ? window : globalThis);
