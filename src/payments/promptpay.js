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
  var MARK_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIwAAACMCAMAAACZHrEMAAAAwFBMVEXXsExemJnl0ZvfwXIaLEuSmqklU2ISGzqmxMZea4KttMDOoC7u48E2f4A9gYOXwb9RVGz9/f0DFDgTJkgADTMmdXYOIUQKHUHo8PBzfJB7hZfk5+palJU0e3xLWXJtfJAAByzS1txqd4vY3OHTpzk4RmIqOFZXYnqbo7GTnKvHzNTt7vFGUmyCipykqraIkaG0usRRXXWpsb369ehETGbL0djMnSZjbYS7wcr17tgjME7YtVtxe47b4uUwPlzPoTDiqrmJAAADX0lEQVR42u3a6W7iMBAAYOi992bs2EBKNiYkUI4EKBTo+f5vtWOXllCo1D9ru6uJ1EpBkfg0PjKeoRZ4dNUIQxjCEIYwhCEMYQhDGMIQhjCE+VSYhkeYSRb5ghl2AHzBfM25ZH5gIgwLk9ILTHELQgjpwzA9fAG8pBTCPaZ/AhiUBP85x6Q9nC2IiWcMXGOuGJeCcXYVpMzx0h7EOFcA+HQRBIo5HaZGyYAxwdmpvlNu50wrwfUMspcGHmA6HIcon23uFAOXm16Ts2T++v3K7QT+g5hm4A+G328xIJhjTLP6rpTeYOq/ZrnT1VTFXJ7VFw7Tzg7sYMKwHngTmfBnu+HLnLkM2z98wrQJ8w4mJAxhCEOY/xSTDkwO7AVmwjq+YNKlTFqeDFORcwZjLzApVmOk0JFxP0wFVmMEg3M8SLbALSbFsgOeryFWB5Z2aBeD1RjBWILVGLPPJA4xShep8BAbp4c3PZuYK12Nwb+++x0Ya3dSh2VTjdlUIdxEps90pZdvwxI4W9q4iCQTkFTC4g7TSnCA4PZ0760NLjCAmOnD/vE26bjBZIfi9bt0g4n3D/5sUmm+OcbMVPXOMUYnWcobTAM/LzzBDDLAvWcZ+YDRm7JETj5xjhkuTUMF+zsAZrOpu8PoIRKS56avAtkqCC7aoSMMDpHEuPQaKuMm9cP8/KEeRg4w2E+XeozMK3xsmqUQYxH4wkFkzBAJng+eb1d5omfOJhe1jOnreSJhGe102HGoepFtjB6ivTjMMDiYBuZDu5hFxrH9xx8Huw9EmKsLS/2mVww2r7GJnUyHh3vKNjHDjjRJeXnwIDOy1G96xqgsQQzkq3eeKu1hppPnA8Lo5RtXzVY5LJotM5XXZs1bWk1CL16Jc/S+knXCuZon/ExvdbWjILC3z0j9mxQ4KbYfjrFDmuJEMcnx3c3x2hpGSL277KzoMbDbaAow15G563bfCc6/OarIN1tstFAqiJQyB7u7p2735tgSRr+j35zhink8jcajkclmvn/r4nVtKzJssndsApwznD+aHfDoxhZmvC3K7GLUiL+c7rTGTmQqx9htgjUf6WGKXxb78VPNCqYsP/DQdc1OZD52rWseYYI1/R6YMIQhDGEIQxjCEIYwhCEMYQhDGMIQhjCfB/MX7zs/V13glp0AAAAASUVORK5CYII=';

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
