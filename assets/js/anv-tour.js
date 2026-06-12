/* ============================================================
   AnvTour — lightweight coach-mark / product-tour engine (2026-06-09)
   Vanilla JS, zero deps, self-contained (injects its own <style>).

   API:
     AnvTour.start(steps, opts)        — run a tour now
     AnvTour.startOnce(key, steps, o)  — run only if localStorage[key] unset (first-run)
     AnvTour.stop()
   step = { sel:"#id|.class", title:"...", text:"..." }   // missing/hidden selectors are skipped
   opts = { autoMs:4500, delay:1200, onDone:fn }

   The tooltip is placed BESIDE the target (below → above → right → left, first
   that fits + does NOT overlap the highlighted element) so it never covers the
   button it explains.
============================================================ */
(function () {
  'use strict';
  if (window.AnvTour) return;

  var GAP = 12, PAD = 6, AUTO_MS = 4500;
  var mask, hole, ring, tip, ttTitle, ttText, ttDots, ttNext, ttPrev;
  var steps = [], idx = 0, timer = null, onDone = null, autoMs = AUTO_MS;

  function injectStyle() {
    if (document.getElementById('anvTourStyle')) return;
    var css =
      '#anvTourMask{position:fixed;inset:0;z-index:99998;display:none}' +
      '#anvTourHole{position:absolute;border-radius:10px;box-shadow:0 0 0 9999px rgba(8,12,16,.70);transition:all .32s cubic-bezier(.4,0,.2,1);pointer-events:none}' +
      '#anvTourRing{position:absolute;border:2px solid var(--anv-brand,#176A61);border-radius:12px;pointer-events:none;animation:anvTpulse 1.15s ease-out infinite;transition:all .32s cubic-bezier(.4,0,.2,1)}' +
      '@keyframes anvTpulse{0%{box-shadow:0 0 0 0 rgba(23,106,97,.55)}100%{box-shadow:0 0 0 14px rgba(23,106,97,0)}}' +
      '#anvTourTip{position:fixed;max-width:264px;background:#fff;color:#13201e;border-radius:12px;padding:12px 14px;box-shadow:0 12px 44px rgba(0,0,0,.5);z-index:99999;display:none;transition:left .3s,top .3s;font:14px/1.5 -apple-system,Segoe UI,Roboto,"Sarabun",sans-serif}' +
      '#anvTtTitle{font-size:14px;font-weight:800;color:var(--anv-brand,#176A61);margin-bottom:4px}' +
      '#anvTtText{font-size:13px;color:#3a4a47;line-height:1.5}' +
      '#anvTtFoot{display:flex;gap:6px;align-items:center;margin-top:11px}' +
      '#anvTtDots{display:flex;gap:5px;flex:1}' +
      '.anv-dot{width:7px;height:7px;border-radius:50%;background:#cbd5e1}.anv-dot.on{background:var(--anv-brand,#176A61)}' +
      '#anvTourTip button{border:0;border-radius:8px;padding:7px 12px;font:inherit;font-size:12px;font-weight:700;cursor:pointer}' +
      '#anvTtNext{background:var(--anv-brand,#176A61);color:#fff}' +
      '#anvTtPrev{background:#eef2f1;color:#3a4a47}' +
      '#anvTtSkip{background:transparent;color:#8a9794;margin-right:2px}' +
      '@media (prefers-reduced-motion:reduce){#anvTourRing{animation:none}}';
    var st = document.createElement('style');
    st.id = 'anvTourStyle'; st.textContent = css;
    document.head.appendChild(st);
  }

  function build() {
    if (mask) return;
    mask = document.createElement('div'); mask.id = 'anvTourMask';
    hole = document.createElement('div'); hole.id = 'anvTourHole';
    ring = document.createElement('div'); ring.id = 'anvTourRing';
    mask.appendChild(hole); mask.appendChild(ring);
    tip = document.createElement('div'); tip.id = 'anvTourTip';
    tip.innerHTML =
      '<div id="anvTtTitle"></div><div id="anvTtText"></div>' +
      '<div id="anvTtFoot"><div id="anvTtDots"></div>' +
      '<button type="button" id="anvTtSkip">ข้าม</button>' +
      '<button type="button" id="anvTtPrev">ย้อน</button>' +
      '<button type="button" id="anvTtNext">ถัดไป</button></div>';
    document.body.appendChild(mask);
    document.body.appendChild(tip);
    ttTitle = document.getElementById('anvTtTitle');
    ttText = document.getElementById('anvTtText');
    ttDots = document.getElementById('anvTtDots');
    ttNext = document.getElementById('anvTtNext');
    ttPrev = document.getElementById('anvTtPrev');
    document.getElementById('anvTtSkip').addEventListener('click', stop);
    ttNext.addEventListener('click', next);
    ttPrev.addEventListener('click', prev);
    mask.addEventListener('click', function (e) { if (e.target === mask) next(); });
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', reflow);
    window.addEventListener('scroll', reflow, true);
  }

  function onKey(e) {
    if (!mask || mask.style.display !== 'block') return;
    if (e.key === 'Escape') stop();
    else if (e.key === 'ArrowRight' || e.key === 'Enter') next();
    else if (e.key === 'ArrowLeft') prev();
  }

  function visible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function curTarget() { var s = steps[idx]; return s ? document.querySelector(s.sel) : null; }

  function setBox(r) {
    var l = r.left - PAD, t = r.top - PAD, w = r.width + PAD * 2, h = r.height + PAD * 2;
    [hole, ring].forEach(function (x) { x.style.left = l + 'px'; x.style.top = t + 'px'; x.style.width = w + 'px'; x.style.height = h + 'px'; });
  }

  function place() {
    var s = steps[idx], t = curTarget();
    if (!t || !visible(t)) {                       // skip missing / hidden steps
      if (idx >= steps.length - 1) { stop(); return; }
      idx++; place(); return;
    }
    try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {}
    setTimeout(function () {
      var r = curTarget() ? curTarget().getBoundingClientRect() : t.getBoundingClientRect();
      setBox(r);
      ttTitle.textContent = s.title || '';
      ttText.textContent = s.text || '';
      ttDots.innerHTML = steps.map(function (_, k) { return '<i class="anv-dot' + (k === idx ? ' on' : '') + '"></i>'; }).join('');
      ttNext.textContent = (idx === steps.length - 1) ? 'จบ' : 'ถัดไป';
      ttPrev.style.visibility = idx === 0 ? 'hidden' : 'visible';
      positionTip(r);
    }, 330);
  }

  // Place the tooltip on the first side (below→above→right→left) where it FITS in
  // the viewport AND does not overlap the highlighted target.
  function positionTip(r) {
    tip.style.display = 'block';
    var tw = tip.offsetWidth || 264, th = tip.offsetHeight || 120;
    var vw = window.innerWidth, vh = window.innerHeight;
    function cl(v, max) { return Math.max(8, Math.min(v, max - 8)); }
    var cands = [
      { l: cl(r.left, vw - tw), t: r.bottom + GAP },
      { l: cl(r.left, vw - tw), t: r.top - th - GAP },
      { l: r.right + GAP, t: cl(r.top, vh - th) },
      { l: r.left - tw - GAP, t: cl(r.top, vh - th) }
    ];
    function overlaps(c) { return !(c.l + tw < r.left - 4 || c.l > r.right + 4 || c.t + th < r.top - 4 || c.t > r.bottom + 4); }
    var pick = null, i;
    for (i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (c.l >= 8 && c.t >= 8 && c.l + tw <= vw - 8 && c.t + th <= vh - 8 && !overlaps(c)) { pick = c; break; }
    }
    if (!pick) pick = cands[0];
    tip.style.left = Math.max(8, Math.min(pick.l, vw - tw - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(pick.t, vh - th - 8)) + 'px';
  }

  function arm() { clearTimeout(timer); timer = setTimeout(next, autoMs); }
  function next() { clearTimeout(timer); if (idx >= steps.length - 1) { stop(); return; } idx++; place(); arm(); }
  function prev() { clearTimeout(timer); if (idx > 0) { idx--; place(); arm(); } }
  function stop() { clearTimeout(timer); if (mask) mask.style.display = 'none'; if (tip) tip.style.display = 'none'; var d = onDone; onDone = null; if (d) try { d(); } catch (_) {} }
  function reflow() {
    if (!mask || mask.style.display !== 'block') return;
    var t = curTarget(); if (!t) return;
    var r = t.getBoundingClientRect(); setBox(r); positionTip(r);
  }

  function start(s, opts) {
    if (!s || !s.length) return;
    injectStyle(); build();
    steps = s.slice(); idx = 0; opts = opts || {};
    autoMs = opts.autoMs || AUTO_MS; onDone = opts.onDone || null;
    mask.style.display = 'block'; place(); arm();
  }

  function startOnce(key, s, opts) {
    try { if (localStorage.getItem(key)) return; } catch (_) {}
    opts = opts || {};
    var orig = opts.onDone;
    opts.onDone = function () { try { localStorage.setItem(key, '1'); } catch (_) {} if (orig) orig(); };
    var delay = opts.delay || 1200;
    setTimeout(function () { start(s, opts); }, delay);
  }

  window.AnvTour = { start: start, startOnce: startOnce, stop: stop };
})();
