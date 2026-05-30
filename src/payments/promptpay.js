// PromptPay dynamic QR — pure EMVCo payload builder (no payment gateway, no fees).
// Generates the standard Thai PromptPay QR string with an embedded amount, so a
// customer's banking app prefills the exact amount. Confirmation is still manual
// (admin sees the transfer / slip) — this is the "QR-first, Omise-later" step.
//
// Browser: window.PromptPayQR.{ buildPayload, render }
// Node:    module.exports (for tests/promptpay-checks.js)
//
// Algorithm = canonical PromptPay (matches the widely-used `promptpay-qr` lib).
(function (root) {
  'use strict';

  // PiChang square mark for the QR center badge (branded QR).
  var MARK_DATA_URL = 'data:image/png;base64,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';

  // TLV field: 2-char id + 2-digit length + value.
  function _f(id, value) {
    value = String(value);
    return id + ('00' + value.length).slice(-2) + value;
  }

  // Normalise a target to PromptPay form:
  //  - phone 0XXXXXXXXX -> 0066XXXXXXXXX (13 digits, drop leading 0, prefix 66)
  //  - national ID / tax ID (13 digits) -> as-is
  //  - e-wallet (15 digits) -> as-is
  function _formatTarget(id) {
    var s = String(id || '').replace(/[^0-9]/g, '');
    if (s.length >= 13) return s;            // citizen id (13) or e-wallet (15)
    s = s.replace(/^0/, '66');               // phone: drop leading 0, add country code
    return ('0000000000000' + s).slice(-13); // left-pad to 13
  }

  // CRC16-CCITT (poly 0x1021, init 0xFFFF, no reflection) → 4 upper-hex chars.
  function _crc16(data) {
    var crc = 0xFFFF;
    for (var i = 0; i < data.length; i++) {
      crc ^= data.charCodeAt(i) << 8;
      for (var j = 0; j < 8; j++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xFFFF;
      }
    }
    return ('000' + crc.toString(16).toUpperCase()).slice(-4);
  }

  // Build the full PromptPay payload. amount in THB (e.g. 590 or 4.22); omit/<=0 → static.
  function buildPayload(id, amount) {
    var target = _formatTarget(id);
    var proxyTag, proxyVal = target;
    if (target.length === 15) proxyTag = '03';            // e-wallet
    else if (/^0066/.test(target)) proxyTag = '01';        // mobile
    else proxyTag = '02';                                  // national / tax id
    var merchant = _f('00', 'A000000677010111') + _f(proxyTag, proxyVal);
    var hasAmt = (amount != null && Number(amount) > 0);
    var payload =
      _f('00', '01') +                       // payload format indicator
      _f('01', hasAmt ? '12' : '11') +       // 12 = dynamic (one-time, w/ amount), 11 = static
      _f('29', merchant) +                   // merchant account info (PromptPay)
      _f('58', 'TH') +                       // country
      _f('53', '764');                       // currency THB
    if (hasAmt) payload += _f('54', Number(amount).toFixed(2));
    payload += '6304';                       // CRC tag + length, value appended below
    return payload + _crc16(payload);
  }

  // Render the QR into a DOM element using the qrcodejs CDN lib (lazy-loaded).
  // Returns the payload string. Browser-only.
  function render(targetEl, id, amount) {
    var payload = buildPayload(id, amount);
    return _loadLib().then(function () {
      if (!targetEl) return payload;
      targetEl.innerHTML = '';
      targetEl.style.position = 'relative';
      targetEl.style.display = 'inline-block';
      // eslint-disable-next-line no-undef
      new QRCode(targetEl, { text: payload, width: 240, height: 240,
        colorDark: '#0D1D3D', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.H });
      // Center PiChang brand badge (QR uses H-level ECC so it still scans).
      var badge = document.createElement('div');
      badge.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);'
        + 'width:56px;height:56px;background:#fff;border-radius:13px;display:flex;'
        + 'align-items:center;justify-content:center;box-shadow:0 1px 5px rgba(0,0,0,.18)';
      var im = document.createElement('img');
      im.src = MARK_DATA_URL; im.alt = 'PiChang';
      im.style.cssText = 'width:44px;height:44px;object-fit:contain';
      badge.appendChild(im);
      targetEl.appendChild(badge);
      return payload;
    });
  }

  function _loadLib() {
    return new Promise(function (resolve, reject) {
      if (typeof QRCode !== 'undefined') return resolve();
      if (typeof document === 'undefined') return reject(new Error('no DOM'));
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('qrcode lib load failed')); };
      document.head.appendChild(s);
    });
  }

  // Build a downloadable payment "card" canvas: branded QR + center mark + caption.
  // opts: { label (company name), qrSize }. Returns Promise<canvas>.
  function toCard(id, amount, opts) {
    opts = opts || {};
    var label = opts.label || 'PiChang Inspect';
    var qs = opts.qrSize || 560;
    var pl = buildPayload(id, amount);
    var clean = String(id).replace(/[^0-9]/g, '');
    var masked = clean.length >= 5 ? (clean.slice(0, 3) + 'xxx' + clean.slice(-2)) : clean;
    function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
    return _loadLib().then(function () {
      return new Promise(function (resolve) {
        var tmp = document.createElement('div');
        // eslint-disable-next-line no-undef
        new QRCode(tmp, { text: pl, width: qs, height: qs, colorDark: '#0D1D3D', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.H });
        var qc = tmp.querySelector('canvas');
        function cap(x, W, top) {
          x.textAlign = 'center';
          x.fillStyle = '#0D1D3D'; x.font = '600 30px Inter,"Segoe UI",Arial,sans-serif';
          x.fillText(label, W / 2, 46);
          var ay = top + qs + 58;
          x.font = '700 46px Inter,"Segoe UI",Arial,sans-serif';
          x.fillText('THB ' + Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), W / 2, ay);
          x.fillStyle = '#6B7A85'; x.font = '22px Inter,"Segoe UI",Arial,sans-serif';
          x.fillText('Scan to pay  •  PromptPay  •  ' + masked, W / 2, ay + 44);
        }
        function draw(qrImg) {
          var padX = 64, top = 72, bot = 168;
          var W = qs + padX * 2, Hh = top + qs + bot;
          var c = document.createElement('canvas'); c.width = W; c.height = Hh;
          var x = c.getContext('2d');
          x.fillStyle = '#fff'; x.fillRect(0, 0, W, Hh);
          x.drawImage(qrImg, padX, top, qs, qs);
          var bd = Math.round(qs * 0.22), pd = Math.round(bd * 0.18), cx = W / 2, cy = top + qs / 2, rad = Math.round(bd * 0.22);
          x.fillStyle = '#fff'; rr(x, cx - bd / 2 - pd, cy - bd / 2 - pd, bd + pd * 2, bd + pd * 2, rad); x.fill();
          var mk = new Image();
          mk.onload = function () { x.drawImage(mk, cx - bd / 2, cy - bd / 2, bd, bd); cap(x, W, top); resolve(c); };
          mk.onerror = function () { cap(x, W, top); resolve(c); };
          mk.src = MARK_DATA_URL;
        }
        if (qc) { draw(qc); }
        else { var qi = tmp.querySelector('img'); if (qi) { var im = new Image(); im.onload = function () { draw(im); }; im.src = qi.src; } else { draw(document.createElement('canvas')); } }
      });
    });
  }

  var api = { buildPayload: buildPayload, render: render, toCard: toCard, _formatTarget: _formatTarget, _crc16: _crc16 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PromptPayQR = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
