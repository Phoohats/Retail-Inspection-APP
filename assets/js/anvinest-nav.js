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
    // 2026-06-12 — Help/Support below Manager. Signed-in: opens an IN-APP modal
    // (type the issue → cloudFn_reportIssue → pings the owner's LINE with org/
    // email/page context). Not signed in / firebase missing: the href falls
    // back to the LINE OA deep link whose "คุยกับทีม" prefill still escalates
    // via line-faq's HELP_RE.
    { href: 'https://line.me/R/ti/p/@037phvik?text='
        + encodeURIComponent('คุยกับทีม — แจ้งปัญหา/สอบถามการใช้งาน (หน้า: '
            + (location.pathname.split('/').pop() || 'index.html') + ')\n'),
      external: true, cls: 'anv-support-link',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:22px;height:22px;display:block"><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.3 9 9 0 0 1-3.8-.8L3 21l2-4.6a8.1 8.1 0 0 1-1.5-4.9A8.38 8.38 0 0 1 12 3.2a8.38 8.38 0 0 1 9 8.3z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg>',
      label: 'แจ้งปัญหา / Support', sub: 'ทีมงานได้รับทาง LINE ทันที', active: /a^/ }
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
      const cls = 'anv-nav-item' + (isActive(item.active) ? ' active' : '')
        + (item.cls ? ' ' + item.cls : '');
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

  // ── In-app support modal (2026-06-12) ─────────────────────────────
  // Lazily injected on first open. Sends via cloudFn_reportIssue so the
  // owner gets a LINE push with org/email/page context; the LINE OA deep
  // link stays available inside the modal as a secondary channel.
  var SUPPORT_LINE_URL = 'https://line.me/R/ti/p/@037phvik?text='
    + encodeURIComponent('คุยกับทีม — แจ้งปัญหา/สอบถามการใช้งาน\n');

  function buildSupportModal() {
    if (document.getElementById('anvSupportOverlay')) return;
    var st = document.createElement('style');
    st.id = 'anvSupportStyle';
    st.textContent =
      '#anvSupportOverlay{position:fixed;inset:0;background:rgba(8,12,16,.55);z-index:99990;display:none;align-items:center;justify-content:center;padding:20px}' +
      '#anvSupportOverlay.active{display:flex}' +
      '#anvSupportBox{background:#fff;color:#13201e;border-radius:14px;width:100%;max-width:420px;padding:18px;box-shadow:0 18px 60px rgba(0,0,0,.4);font:14px/1.5 inherit}' +
      '#anvSupportBox h3{margin:0 0 4px;font-size:16px}' +
      '#anvSupportBox .anv-sup-sub{font-size:12px;color:#6b7a77;margin-bottom:10px}' +
      '#anvSupMsg{width:100%;min-height:110px;resize:vertical;border:1px solid #d4dcda;border-radius:9px;padding:10px;font:inherit;box-sizing:border-box}' +
      '#anvSupStatus{font-size:12.5px;min-height:18px;margin-top:8px}' +
      '#anvSupportBox .anv-sup-row{display:flex;gap:8px;margin-top:10px}' +
      '#anvSupSend{flex:1;border:0;border-radius:9px;padding:11px;background:var(--anv-brand,#176A61);color:#fff;font:inherit;font-weight:700;cursor:pointer}' +
      '#anvSupSend:disabled{opacity:.55;cursor:default}' +
      '#anvSupCancel{border:1px solid #d4dcda;border-radius:9px;padding:11px 14px;background:#fff;color:#3a4a47;font:inherit;cursor:pointer}' +
      '#anvSupportBox .anv-sup-line{display:block;margin-top:10px;font-size:12.5px;color:#06C755;text-decoration:none;font-weight:600}';
    document.head.appendChild(st);

    var ov = document.createElement('div');
    ov.id = 'anvSupportOverlay';
    ov.innerHTML =
      '<div id="anvSupportBox" role="dialog" aria-modal="true" aria-label="แจ้งปัญหา">' +
      '<h3>แจ้งปัญหา / ติดต่อทีมงาน</h3>' +
      '<div class="anv-sup-sub">พิมพ์ปัญหาที่เจอหรือคำถาม — ทีมงานได้รับแจ้งทาง LINE ทันที</div>' +
      '<textarea id="anvSupMsg" maxlength="1000" placeholder="เช่น กดบันทึกแล้วรูปไม่ขึ้น ที่หน้าตรวจห้อง A-101..."></textarea>' +
      '<div id="anvSupStatus"></div>' +
      '<div class="anv-sup-row">' +
      '<button type="button" id="anvSupSend">ส่งให้ทีมงาน</button>' +
      '<button type="button" id="anvSupCancel">ยกเลิก</button>' +
      '</div>' +
      '<a class="anv-sup-line" href="' + SUPPORT_LINE_URL + '" target="_blank" rel="noopener">หรือทักผ่าน LINE @037phvik ↗</a>' +
      '</div>';
    document.body.appendChild(ov);

    function close() { ov.classList.remove('active'); }
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('anvSupCancel').addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && ov.classList.contains('active')) close();
    });

    document.getElementById('anvSupSend').addEventListener('click', function () {
      var btn = this;
      var msgEl = document.getElementById('anvSupMsg');
      var status = document.getElementById('anvSupStatus');
      var msg = (msgEl.value || '').trim();
      if (msg.length < 5) { status.style.color = '#b54708'; status.textContent = 'พิมพ์รายละเอียดอย่างน้อย 5 ตัวอักษรนะครับ'; return; }
      btn.disabled = true; btn.textContent = 'กำลังส่ง...';
      status.style.color = '#6b7a77'; status.textContent = '';
      var page = (location.pathname.split('/').pop() || 'index.html');
      firebase.functions().httpsCallable('cloudFn_reportIssue')({ message: msg, page: page })
        .then(function () {
          status.style.color = '#15803d';
          status.textContent = '✅ ส่งแล้ว — ทีมงานได้รับแจ้งทาง LINE เรียบร้อย';
          msgEl.value = '';
          setTimeout(close, 1600);
        })
        .catch(function (e) {
          status.style.color = '#b42318';
          status.textContent = (e && e.message ? e.message : 'ส่งไม่สำเร็จ')
            + ' — ลองใหม่ หรือทักผ่านลิงก์ LINE ด้านล่าง';
        })
        .then(function () { btn.disabled = false; btn.textContent = 'ส่งให้ทีมงาน'; });
    });
  }

  function openSupportModal() {
    buildSupportModal();
    var ov = document.getElementById('anvSupportOverlay');
    ov.classList.add('active');
    var t = document.getElementById('anvSupMsg');
    if (t) setTimeout(function () { t.focus(); }, 60);
  }

  function wireSupport() {
    var a = document.querySelector('.anv-support-link');
    if (!a) return;
    a.addEventListener('click', function (e) {
      // Signed-in → in-app modal. Otherwise let the LINE deep link work.
      var user = null;
      try { user = window.firebase && firebase.auth && firebase.auth().currentUser; } catch (_) {}
      if (!user || !firebase.functions) return;
      e.preventDefault();
      openSupportModal();
    });
  }

  // ── Bootstrap ──
  function init() {
    // Don't run twice on the same page.
    if (document.getElementById('anvDrawer')) return;
    buildDrawer();
    injectHamburger();
    wire();
    wireSupport();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
