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
      // eslint-disable-next-line no-undef
      new QRCode(targetEl, { text: payload, width: 220, height: 220, correctLevel: QRCode.CorrectLevel.M });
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

  var api = { buildPayload: buildPayload, render: render, _formatTarget: _formatTarget, _crc16: _crc16 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PromptPayQR = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
