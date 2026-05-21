/* ============================================================
   Anvinest Navigation — Hamburger drawer (mobile) + Sidebar (desktop)
   Round 2 of brand-system rollout · 2026-05-19

   How it works:
   - On every page that loads this script, the DOMContentLoaded
     handler injects:
       1. A hamburger button into .app-header (left side)
       2. A drawer <aside class="anv-drawer"> with the full nav
       3. An overlay <div class="anv-drawer-overlay"> for tap-to-close
   - CSS in anvinest-theme.css controls responsive behavior:
       * < 1080 px → drawer hidden, slides in on hamburger tap
       * ≥ 1080 px → drawer pinned permanently, hamburger hidden,
                     body gets padding-left: 240px
   - No HTML changes needed in the 5 pages beyond the <script> tag.
   ============================================================ */

(function () {
  'use strict';

  // ── Inline Anvinest mark — same as anvinest-theme.css uses ──
  // 2026-05-20: replaced arch-icon approximation with the official
  // wordmark. The arch glyph + ANVINEST text now live in one SVG;
  // the duplicate "ANVINEST" text node in the drawer head is removed
  // below since the wordmark already says it.
  const LOGO_SVG = '<svg viewBox="0 0 267 81" xmlns="http://www.w3.org/2000/svg" aria-label="ANVINEST">'
    + '<path d="M24.3248 51.0184C24.3248 51.0184 26.6162 55.4524 27.909 58.0442H31.9285L21.7774 38.8091H20.8558L10.9863 58.0442H12.548L15.9019 51.0184H24.3376H24.3248ZM20.0365 42.6586L23.9536 50.2307H16.2219L20.0365 42.6586Z" fill="#fff"/>'
    + '<path d="M65.5816 58.0442V38.8091H64.2631V52.9495L51.0783 38.8091H47.2124V58.0442H48.3389V40.791L64.6856 58.0442H65.5816Z" fill="#fff"/>'
    + '<path d="M101.668 38.8091L93.6806 54.5503L85.1168 38.8091H81.3149L91.722 58.0442H93.0405L103.089 38.8091H101.668Z" fill="#fff"/>'
    + '<path d="M122.546 38.8091H118.821V58.0442H122.546V38.8091Z" fill="#fff"/>'
    + '<path d="M160.154 58.0442V38.8091H158.823V52.9495L145.638 38.8091H141.785V58.0442H142.912V40.791L159.246 58.0442H160.154Z" fill="#fff"/>'
    + '<path d="M192.374 38.8091H178.216V58.0442H192.31V57.1675H181.98V48.3377H188.79V47.5119H181.98V39.6603H192.374V38.8091Z" fill="#fff"/>'
    + '<path d="M213.445 57.9806C215.647 58.1839 217.503 57.8409 218.949 56.9642C220.383 56.0876 221.215 54.8679 221.433 53.3052C221.561 52.327 221.394 51.4249 220.959 50.5991C220.511 49.7733 219.884 49.1381 219.039 48.6299C218.22 48.1344 216.875 47.4483 215.019 46.5844C213.15 45.7205 211.832 44.9455 211.102 44.2721C210.424 43.6369 210.129 42.9 210.245 42.0869C210.309 41.4389 210.693 40.8545 211.384 40.2955C212.075 39.8 213.061 39.6095 214.328 39.7111C215.672 39.8254 216.837 40.3082 217.759 41.1721C217.976 41.3627 218.156 41.566 218.501 41.998L219.461 41.3754C218.501 40.359 217.746 39.8 216.978 39.5078C216.146 39.1775 215.237 38.9742 214.251 38.8853C212.485 38.7328 210.949 39.0504 209.694 39.8254C208.427 40.6131 207.723 41.6422 207.531 42.9762C207.403 43.8147 207.569 44.6533 208.004 45.441C208.414 46.2414 209.067 46.9274 209.963 47.4864C210.859 48.0582 212.203 48.7442 213.842 49.4684C215.8 50.345 217.08 51.0946 217.733 51.7553C218.386 52.3905 218.668 53.1782 218.552 54.0802C218.45 54.9442 217.912 55.7064 216.965 56.3544C215.954 57.015 214.687 57.2564 213.278 57.0786C211.013 56.7864 209.745 56.0495 207.761 53.8388L206.929 54.5757C208.388 56.3163 211.141 57.7392 213.432 57.9298L213.445 57.9806Z" fill="#fff"/>'
    + '<path d="M256.469 38.8345H233.222V39.6603H243.079V58.0441H246.804V39.6603H256.469V38.8345Z" fill="#fff"/>'
    + '<path d="M163.637 20.8572L190.16 2.90527H179.216L155.214 19.4977H153.576L129.74 2.90527H103.819L77.3081 20.8572H88.24L112.242 4.26469H113.66L137.728 20.8572H163.637Z" fill="#fff"/>'
    + '</svg>';

  // ── Nav entries — keep small, action-oriented ──
  // active: regex matched against location.pathname so the right
  // item gets highlighted on each page.
  const NAV = [
    { href: 'index.html',     icon: '🏠', label: 'ห้องทั้งหมด',  sub: 'Rooms',         active: /index\.html|inspect\.html|^\/$/i },
    { href: 'dashboard.html', icon: '📊', label: 'Dashboard',  sub: 'ภาพรวม',         active: /dashboard\.html/i },
    { href: 'defects.html',   icon: '⚠️', label: 'Defects',    sub: 'ปัญหาที่พบ',     active: /defects\.html/i },
    { href: 'manager.html',   icon: '🔐', label: 'Manager',    sub: 'เครื่องมือ',     active: /manager\.html/i }
  ];

  // Bottom secondary items (appears at the foot of the drawer)
  const NAV_FOOTER = [
    // Round 3 (2026-05-19): wired to manager.html#brand-settings anchor
    { href: 'manager.html#brand-settings', icon: '🎨', label: 'Brand Settings',
      sub: 'ตั้งค่าตราบริษัท', active: /manager\.html#brand-settings/i }
  ];

  function buildDrawer() {
    const path = (location.pathname || '').toLowerCase();
    const isActive = (rx) => rx.test(path);

    const navHTML = NAV.map(function (item) {
      const cls = 'anv-nav-item' + (isActive(item.active) ? ' active' : '');
      return ''
        + '<a class="' + cls + '" href="' + item.href + '">'
        +   '<span class="anv-nav-icon" aria-hidden="true">' + item.icon + '</span>'
        +   '<span class="anv-nav-text">'
        +     '<span class="anv-nav-label">' + item.label + '</span>'
        +     '<span class="anv-nav-sub">' + item.sub + '</span>'
        +   '</span>'
        + '</a>';
    }).join('');

    const footerHTML = NAV_FOOTER.map(function (item) {
      const active = item.active && isActive(item.active);
      const cls = 'anv-nav-item'
        + (item.disabled ? ' disabled' : '')
        + (active ? ' active' : '');
      const hrefAttr = item.href ? ' href="' + item.href + '"' : '';
      const ariaAttr = item.disabled ? ' aria-disabled="true"' : '';
      return ''
        + '<a class="' + cls + '"' + hrefAttr + ariaAttr + '>'
        +   '<span class="anv-nav-icon" aria-hidden="true">' + item.icon + '</span>'
        +   '<span class="anv-nav-text">'
        +     '<span class="anv-nav-label">' + item.label + '</span>'
        +     '<span class="anv-nav-sub">' + item.sub + '</span>'
        +   '</span>'
        + '</a>';
    }).join('');

    const drawerHTML = ''
      + '<aside class="anv-drawer" id="anvDrawer" aria-label="Main navigation" aria-hidden="true">'
      +   '<div class="anv-drawer-head">'
      // 2026-05-22: logo wraps an <a href="index.html"> so users can
      // click it to return Home — a habit migrated from most webapps.
      // Plain anchor avoids hijacking back-stack like history.replaceState.
      +     '<a class="anv-drawer-logo anv-drawer-logo-link" href="index.html"'
      +       ' aria-label="กลับหน้าหลัก" title="กลับหน้าหลัก">'
      +       LOGO_SVG
      +     '</a>'
      +     '<div class="anv-drawer-brand">'
      // 2026-05-20: removed duplicate "ANVINEST" text — the wordmark
      // SVG above already carries the company name. Tagline only.
      +       '<div class="anv-drawer-sub">Development Partners</div>'
      +     '</div>'
      +     '<button type="button" class="anv-drawer-close" aria-label="ปิดเมนู" id="anvDrawerClose">✕</button>'
      +   '</div>'
      +   '<nav class="anv-nav">' + navHTML + '</nav>'
      +   '<div class="anv-drawer-spacer"></div>'
      +   '<nav class="anv-nav anv-nav-footer">' + footerHTML + '</nav>'
      +   '<div class="anv-drawer-meta">Retail Inspection · v1.0</div>'
      + '</aside>'
      + '<div class="anv-drawer-overlay" id="anvDrawerOverlay" aria-hidden="true"></div>';

    document.body.insertAdjacentHTML('beforeend', drawerHTML);
  }

  function injectHamburger() {
    const header = document.querySelector('.app-header');
    if (!header) return;
    // If a hamburger is already there (e.g. someone manually added one)
    // do not duplicate.
    if (header.querySelector('.anv-menu-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'anv-menu-btn';
    btn.setAttribute('aria-label', 'เปิดเมนู');
    btn.setAttribute('aria-controls', 'anvDrawer');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<span aria-hidden="true">☰</span>';

    // Insert as the very first child of .header-left (or the header
    // itself if .header-left is missing).
    const left = header.querySelector('.header-left') || header;
    left.insertBefore(btn, left.firstChild);
  }

  function wire() {
    const drawer = document.getElementById('anvDrawer');
    const overlay = document.getElementById('anvDrawerOverlay');
    const closeBtn = document.getElementById('anvDrawerClose');
    const openBtn = document.querySelector('.anv-menu-btn');
    if (!drawer || !overlay) return;

    function setOpen(state) {
      drawer.classList.toggle('active', state);
      overlay.classList.toggle('active', state);
      drawer.setAttribute('aria-hidden', state ? 'false' : 'true');
      overlay.setAttribute('aria-hidden', state ? 'false' : 'true');
      if (openBtn) openBtn.setAttribute('aria-expanded', state ? 'true' : 'false');
      document.body.classList.toggle('anv-drawer-open', state);
    }

    if (openBtn)  openBtn.addEventListener('click', function () { setOpen(true); });
    if (closeBtn) closeBtn.addEventListener('click', function () { setOpen(false); });
    overlay.addEventListener('click', function () { setOpen(false); });

    // ESC closes the drawer
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && drawer.classList.contains('active')) {
        setOpen(false);
      }
    });

    // Tapping a nav link inside the drawer closes the drawer first so
    // the next page render isn't competing with a slide-out animation.
    drawer.querySelectorAll('a.anv-nav-item:not(.disabled)').forEach(function (a) {
      a.addEventListener('click', function () { setOpen(false); });
    });
  }

  // ── Bootstrap ──
  function init() {
    // Don't run twice on the same page.
    if (document.getElementById('anvDrawer')) return;
    buildDrawer();
    injectHamburger();
    wire();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
