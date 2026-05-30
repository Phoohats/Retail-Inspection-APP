// PromptPay dynamic-QR payload — FUNCTIONAL unit test (executes the real builder).
// Known vector: phone 0899999999 + 4.22 THB (matches the canonical promptpay-qr lib).
// Run: node tests/promptpay-checks.js

'use strict';

const path = require('path');
const PP = require(path.resolve(__dirname, '..', 'src/payments/promptpay.js'));

let pass = 0, fail = 0;
function check(label, condition, detail) {
  if (condition) { console.log('PASS:', label); pass++; }
  else           { console.error('FAIL:', label, detail != null ? '— ' + detail : ''); fail++; }
}

// ── phone target formatting ──
check('P1 phone 0899999999 → 0066899999999', PP._formatTarget('0899999999') === '0066899999999',
  PP._formatTarget('0899999999'));
check('P2 phone with dashes normalises', PP._formatTarget('08-9999-9999') === '0066899999999');

// ── dynamic payload (with amount) ──
const dyn = PP.buildPayload('0899999999', 4.22);
check('P3 starts with payload format 000201', /^000201/.test(dyn));
check('P4 dynamic flag 010212 (one-time, has amount)', dyn.indexOf('010212') === 0 || dyn.indexOf('010212') > 0);
check('P5 PromptPay AID present', dyn.indexOf('0016A000000677010111') >= 0);
check('P6 mobile proxy 01 + 0066 number', dyn.indexOf('01130066899999999') >= 0);
check('P7 country TH', dyn.indexOf('5802TH') >= 0);
check('P8 currency THB 764', dyn.indexOf('5303764') >= 0);
check('P9 amount tag 54 = 4.22', dyn.indexOf('54044.22') >= 0);
check('P10 CRC valid (recompute matches last 4 chars)',
  PP._crc16(dyn.slice(0, -4)) === dyn.slice(-4),
  'expected ' + PP._crc16(dyn.slice(0, -4)) + ' got ' + dyn.slice(-4));

// ── static payload (no amount) ──
const stat = PP.buildPayload('0899999999');
check('P11 static flag 010211 when no amount', stat.indexOf('010211') >= 0);
check('P12 static has no amount tag 5404', stat.indexOf('5404') === -1);
check('P13 static CRC valid', PP._crc16(stat.slice(0, -4)) === stat.slice(-4));

// ── national ID target → proxy tag 02 ──
const nat = PP.buildPayload('1234567890123', 590);
check('P14 13-digit national id → proxy 02', nat.indexOf('02131234567890123') >= 0);
check('P15 national id amount 590.00 + CRC valid',
  nat.indexOf('5406590.00') >= 0 && PP._crc16(nat.slice(0, -4)) === nat.slice(-4));

console.log('\nPromptPay QR payload: ' + pass + ' passed, ' + fail + ' failed.');
process.exit(fail > 0 ? 1 : 0);
