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
  const LOGO_SVG = '<svg viewBox="0 0 520 160" xmlns="http://www.w3.org/2000/svg" aria-label="PiChang Inspect by BuildFlow">'
    + '<rect width="520" height="160" fill="none"/>'
    + '<text x="24" y="72" font-family="Inter,Arial,sans-serif" font-size="54" font-weight="800" fill="#ffffff">PiChang</text>'
    + '<text x="24" y="118" font-family="Inter,Arial,sans-serif" font-size="42" fill="#7cc8c3" letter-spacing="12">Inspect</text>'
    + '<text x="260" y="144" font-family="Inter,Arial,sans-serif" font-size="20" fill="#ffffff">by BuildFlow</text>'
    + '</svg>';

  // ── Nav entries — keep small, action-oriented ──
  // active: regex matched against location.pathname so the right
  // item gets highlighted on each page.
  const NAV = [
    { href: 'index.html',     icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><path d="M3 9.5 12 3l9 6.5"/><path d="M5 9V21h14V9"/><path d="M9.5 21v-6h5v6"/></svg>', label: 'ห้องทั้งหมด',  sub: 'Rooms',         active: /index\.html|inspect\.html|^\/$/i },
    { href: 'dashboard.html', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-3"/></svg>', label: 'Dashboard',  sub: 'ภาพรวม',         active: /dashboard\.html/i },
    { href: 'defects.html',   icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><path d="M10.3 3.8 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>', label: 'Defects',    sub: 'ปัญหาที่พบ',     active: /defects\.html/i },
    { href: 'manager.html',   icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>', label: 'Manager',    sub: 'เครื่องมือ',     active: /manager\.html/i },
    // 2026-06-12 — Help/Support below Manager: opens the LINE OA with a
    // pre-filled "คุยกับทีม — แจ้งปัญหา" message. line-faq's HELP_RE matches
    // "คุยกับทีม" so the bot both acknowledges the customer AND escalates
    // (pings the platform owner with the message + userId). Page path is
    // appended at build time so bug reports arrive with context.
    { href: 'https://line.me/R/ti/p/@037phvik?text='
        + encodeURIComponent('คุยกับทีม — แจ้งปัญหา/สอบถามการใช้งาน (หน้า: '
            + (location.pathname.split('/').pop() || 'index.html') + ')\n'),
      external: true,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.3 9 9 0 0 1-3.8-.8L3 21l2-4.6a8.1 8.1 0 0 1-1.5-4.9A8.38 8.38 0 0 1 12 3.2a8.38 8.38 0 0 1 9 8.3z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg>',
      label: 'แจ้งปัญหา / Support', sub: 'LINE @037phvik ↗', active: /a^/ }
  ];

  // Bottom secondary items (appears at the foot of the drawer)
  const NAV_FOOTER = [
    // Round 3 (2026-05-19): wired to manager.html#brand-settings anchor
    { href: 'manager.html#brand-settings', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><circle cx="13.5" cy="6.5" r="1.3"/><circle cx="17.5" cy="11" r="1.3"/><circle cx="8" cy="7" r="1.3"/><circle cx="6.5" cy="12.5" r="1.3"/><path d="M12 2a10 10 0 0 0 0 20 2.5 2.5 0 0 0 2.5-2.5 2.4 2.4 0 0 0-.6-1.6 2.4 2.4 0 0 1 1.9-3.9H18a4 4 0 0 0 4-4 10 10 0 0 0-10-8z"/></svg>', label: 'Brand Settings',
      sub: 'ตั้งค่าตราบริษัท', active: /manager\.html#brand-settings/i }
  ];

  function buildDrawer() {
    const path = (location.pathname || '').toLowerCase();
    const isActive = (rx) => rx.test(path);

    const navHTML = NAV.map(function (item) {
      const cls = 'anv-nav-item' + (isActive(item.active) ? ' active' : '');
      const ext = item.external ? ' target="_blank" rel="noopener"' : '';
      return ''
        + '<a class="' + cls + '" href="' + item.href + '"' + ext + '>'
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
