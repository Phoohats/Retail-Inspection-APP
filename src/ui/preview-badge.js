// preview-badge.js — U1.2 2026-11-15. Shows a thin band on TEST links only
// (Firebase preview channels "<site>--<channel>-<hash>.web.app", localhost),
// never on the live site. It says which build is open and what the phone
// supports, so a screenshot from the owner's iPhone answers "is this the
// new version?" and "does this phone keep the category tabs on top?"
// without guessing. Text only (textContent), no data leaves the page.
(function () {
  var BUILD = 'U1.2';
  function run() {
    try {
      var h = location.hostname || '';
      var isTest = h.indexOf('--') !== -1 || h === 'localhost' || h === '127.0.0.1';
      if (!isTest || document.getElementById('previewBadge')) return;
      var ua = navigator.userAgent || '';
      var m = ua.match(/OS (\d+)_(\d+)/);
      var device = m ? ('iOS ' + m[1] + '.' + m[2]) : ((/Android [\d.]+/.exec(ua) || ['เครื่องอื่น'])[0]);
      var inLine = /\bLine\//i.test(ua) ? ' · ใน LINE' : '';
      var clip = !!(window.CSS && CSS.supports && CSS.supports('overflow', 'clip'));
      var el = document.createElement('div');
      el.id = 'previewBadge';
      el.setAttribute('role', 'note');
      el.style.cssText = 'font:500 12px/1.4 Sarabun,system-ui,sans-serif;background:#fff4d6;color:#6b4500;text-align:center;padding:3px 8px;';
      el.textContent = 'ลิงก์ทดลอง ' + BUILD + ' · ' + device + inLine + ' · แถบหมวด: ' + (clip ? 'แบบปกติ' : 'แบบสำรอง');
      document.body.insertBefore(el, document.body.firstChild);
    } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
