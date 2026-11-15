// safe-html.js — 2026-11-15 security fix (stored XSS).
//
// Text typed by users (room number, building, project, item names, notes) and
// ids read from Firestore were pasted straight into innerHTML templates and
// into inline handlers such as onclick="confirmDeleteRoom('${id}','${unit}')".
// A room number like  x');alert(1);//  then ran as code for whoever opened
// the page. escapeHtml() alone does NOT protect an inline handler: the browser
// turns &#39; back into ' before the handler runs as JavaScript.
//
//   escHtml(v)  — text or attribute value inside HTML:  <b>${escHtml(name)}</b>
//   jsArg(v)    — one argument inside an inline handler, quotes included:
//                 onclick="openInspection(${jsArg(r.id)})"
//                 JSON.stringify makes a valid JS string literal, then escHtml
//                 makes that literal safe inside the HTML attribute.
(function (g) {
  var MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
  function escHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"'`]/g, function (c) { return MAP[c]; });
  }
  function jsArg(v) {
    return escHtml(JSON.stringify(String(v == null ? '' : v)));
  }
  g.escHtml = escHtml;
  g.jsArg = jsArg;
  if (typeof g.escapeHtml !== 'function') g.escapeHtml = escHtml;
})(typeof window !== 'undefined' ? window : globalThis);
