// preview-badge.js — U1.2 2026-11-15. Shows a thin band on TEST links only
// (Firebase preview channels "<site>--<channel>-<hash>.web.app", localhost),
// never on the live site. It says which build is open and, on the inspect
// page, whether the category tabs REALLY stay on top while scrolling
// (measured after the user scrolls, not guessed from CSS), so a screenshot
// from the owner's iPhone answers "is this the new version?" and "do the
// tabs stick on this phone?". Text only (textContent), no data leaves.
(function () {
  var BUILD = 'U1.3';
  function run() {
    try {
      var h = location.hostname || '';
      // Firebase preview channels only; a Thai custom domain (punycode
      // "xn--…") must NOT match.
      var isTest = /--[a-z0-9-]+\.web\.app$/i.test(h) || h === 'localhost' || h === '127.0.0.1';
      if (!isTest || document.getElementById('previewBadge')) return;
      var ua = navigator.userAgent || '';
      var m = ua.match(/OS (\d+)_(\d+)/);
      // (iOS 26+ reports a frozen "18_6" here, so treat the number as a hint.)
      var device = m ? ('iOS ' + m[1] + '.' + m[2]) : ((/Android [\d.]+/.exec(ua) || ['เครื่องอื่น'])[0]);
      var inLine = /\bLine\//i.test(ua) ? ' · ใน LINE' : '';
      var base = 'ลิงก์ทดลอง ' + BUILD + ' · ' + device + inLine;
      var el = document.createElement('div');
      el.id = 'previewBadge';
      el.setAttribute('role', 'note');
      el.style.cssText = 'font:500 12px/1.4 Sarabun,system-ui,sans-serif;background:#fff4d6;color:#6b4500;text-align:center;padding:3px 8px;';
      el.textContent = base;
      document.body.insertBefore(el, document.body.firstChild);
      // Inspect page: once the user has scrolled past the tabs, check where they are.
      var tabs = document.getElementById('catTabs');
      if (!tabs || !window.addEventListener) return;
      el.textContent = base + ' · แถบหมวด: เลื่อนจอลงเพื่อเช็ก';
      var start = null;
      window.addEventListener('scroll', function () {
        try {
          var r = tabs.getBoundingClientRect();
          var y = window.scrollY || window.pageYOffset || 0;
          if (start === null) start = r.top + y;
          if (y < start + 120) return;
          el.textContent = base + ' · แถบหมวดติดบน: ' + (r.top <= 2 && r.bottom > 0 ? 'ได้ ✓' : 'ไม่ได้ ✗');
        } catch (_) {}
      }, { passive: true });
    } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
