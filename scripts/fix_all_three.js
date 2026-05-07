'use strict';
// fix_all_three.js — Fix print / Excel export / signature pad
// Run: node scripts/fix_all_three.js

const fs = require('fs');
const path = require('path');
const inspPath = path.join(__dirname, '..', 'inspect.html');
const dashPath = path.join(__dirname, '..', 'dashboard.html');

// ── paren-aware fn boundary finder ───────────────────────────────────────
function findFnEnd(src, fnStart) {
  let depth = 0, parenDepth = 0, i = fnStart, fnEnd = -1, inBody = false;
  while (i < src.length) {
    const c = src[i];
    if (!inBody) {
      if (c === '(') parenDepth++;
      else if (c === ')') parenDepth--;
      else if (c === '{' && parenDepth === 0) { inBody = true; depth = 1; }
    } else {
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
    }
    i++;
  }
  return fnEnd;
}

let inspSrc = fs.readFileSync(inspPath, 'utf8');
let dashSrc = fs.readFileSync(dashPath, 'utf8');

// ════════════════════════════════════════════════════════════════════════
// FIX 1: printOrShare — add double-RAF so DOM paints before window.print()
// ════════════════════════════════════════════════════════════════════════
const POR_MARKER = 'function printOrShare()';
const porStart = inspSrc.indexOf(POR_MARKER);
if (porStart === -1) { console.error('FAIL: printOrShare not found'); process.exit(1); }
const porEnd = findFnEnd(inspSrc, porStart);

const NEW_PRINT_OR_SHARE = [
  'function printOrShare() {',
  '  buildPrintDoc();',
  '  // Double requestAnimationFrame ensures the browser has fully painted',
  '  // the new printDoc innerHTML before the print dialog opens.',
  '  // Single RAF is enough for gesture activation on iOS 15+.',
  "  var _isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');",
  '  requestAnimationFrame(function() {',
  '    requestAnimationFrame(function() {',
  '      if (_isIOS) {',
  "        showToast('กด Share → Save to Files หรือ Print เพื่อบันทึก PDF', 'success');",
  '      }',
  '      window.print();',
  '      setTimeout(function() {',
  "        var pd = document.getElementById('printDoc');",
  "        if (pd) pd.innerHTML = '';",
  '      }, 3000);',
  '    });',
  '  });',
  '}'
].join('\n');

inspSrc = inspSrc.slice(0, porStart) + NEW_PRINT_OR_SHARE + inspSrc.slice(porEnd);
console.log('FIX-1: printOrShare double-RAF applied');

// ════════════════════════════════════════════════════════════════════════
// FIX 2: initSigPad — add Touch Events drawing path for iOS reliability
// ════════════════════════════════════════════════════════════════════════
const ISP_MARKER = 'function initSigPad()';
const ispStart = inspSrc.indexOf(ISP_MARKER);
if (ispStart === -1) { console.error('FAIL: initSigPad not found'); process.exit(1); }
const ispEnd = findFnEnd(inspSrc, ispStart);

// Replacement: keeps pointer events for desktop/stylus + adds touch for iOS
const NEW_INIT_SIGPAD = [
  'function initSigPad() {',
  "  const canvas = document.getElementById('sigPadCanvas');",
  '  if (!canvas) { console.error("sigPadCanvas not found"); return; }',
  '  const wrap = canvas.parentElement;',
  '  const dpr = window.devicePixelRatio || 1;',
  '  const rect = wrap.getBoundingClientRect();',
  '  const width = Math.max(Math.floor(rect.width), 280);',
  '  const height = Math.max(Math.floor(rect.height), 240);',
  '  canvas.width = Math.floor(width * dpr);',
  '  canvas.height = Math.floor(height * dpr);',
  "  canvas.style.width = width + 'px';",
  "  canvas.style.height = height + 'px';",
  '',
  '  // Clone canvas to wipe old event listeners',
  '  const fresh = canvas.cloneNode(true);',
  '  canvas.parentNode.replaceChild(fresh, canvas);',
  "  const cv = document.getElementById('sigPadCanvas');",
  "  sigPadCtx = cv.getContext('2d');",
  '  sigPadCtx.scale(dpr, dpr);',
  "  sigPadCtx.strokeStyle = '#111827';",
  '  sigPadCtx.lineWidth = 3;',
  "  sigPadCtx.lineCap = 'round';",
  "  sigPadCtx.lineJoin = 'round';",
  '  sigDrawing = false;',
  '  sigHasMark = false;',
  '',
  '  function getPoint(e) {',
  '    var src = (e.touches && e.touches.length) ? e.touches[0]',
  '             : (e.changedTouches && e.changedTouches.length) ? e.changedTouches[0]',
  '             : e;',
  '    var r = cv.getBoundingClientRect();',
  '    return { x: src.clientX - r.left, y: src.clientY - r.top };',
  '  }',
  '',
  '  // ── Drawing logic ─────────────────────────────────',
  '  function startDraw(e) {',
  '    e.preventDefault();',
  '    sigDrawing = true;',
  '    var p = getPoint(e);',
  '    sigPadCtx.beginPath();',
  '    sigPadCtx.moveTo(p.x, p.y);',
  '  }',
  '  function moveDraw(e) {',
  '    e.preventDefault();',
  '    if (!sigDrawing) return;',
  '    var p = getPoint(e);',
  '    sigPadCtx.lineTo(p.x, p.y);',
  '    sigPadCtx.stroke();',
  '    sigHasMark = true;',
  '  }',
  '  function endDraw(e) {',
  '    e.preventDefault();',
  '    sigDrawing = false;',
  '  }',
  '',
  '  // ── Touch events (primary for iOS/mobile) ─────────',
  "  cv.addEventListener('touchstart', startDraw, { passive: false });",
  "  cv.addEventListener('touchmove',  moveDraw,  { passive: false });",
  "  cv.addEventListener('touchend',   endDraw,   { passive: false });",
  "  cv.addEventListener('touchcancel',endDraw,   { passive: false });",
  '',
  '  // ── Pointer events (stylus + desktop mouse) ───────',
  "  cv.addEventListener('pointerdown', function(e) {",
  "    if (e.pointerType === 'touch') return; // handled by touch events above",
  '    startDraw(e);',
  '    if (cv.setPointerCapture) try { cv.setPointerCapture(e.pointerId); } catch(_){}',
  '  }, { passive: false });',
  "  cv.addEventListener('pointermove', function(e) {",
  "    if (e.pointerType === 'touch') return;",
  '    moveDraw(e);',
  '  }, { passive: false });',
  "  cv.addEventListener('pointerup',     function(e) { if (e.pointerType !== 'touch') endDraw(e); }, { passive: false });",
  "  cv.addEventListener('pointercancel', function(e) { if (e.pointerType !== 'touch') endDraw(e); }, { passive: false });",
  '}'
].join('\n');

inspSrc = inspSrc.slice(0, ispStart) + NEW_INIT_SIGPAD + inspSrc.slice(ispEnd);
console.log('FIX-2: initSigPad touch+pointer events applied');

// ════════════════════════════════════════════════════════════════════════
// FIX 3A: Add exportThisInspection() function to inspect.html
// Insert just before printOrShare (so it's near related print/export code)
// ════════════════════════════════════════════════════════════════════════
const EXPORT_FN_INSERT_BEFORE = 'function printOrShare()';
const insertAt = inspSrc.indexOf(EXPORT_FN_INSERT_BEFORE);

const EXPORT_FN = [
  '// ── Export current inspection to Excel (HTML-Blob) ──────────────',
  'function exportThisInspection() {',
  '  collectMeta();',
  '  const insp = inspection || {};',
  '  const u = currentUnit || {};',
  '  const items = insp.items || [];',
  '  if (!items.length && !insp.id) {',
  "    showToast('ไม่มีข้อมูลการตรวจที่จะ Export', 'error');",
  '    return;',
  '  }',
  "  var resultLabel = { pass: 'ผ่าน', fail: 'ไม่ผ่าน', conditional_pass: 'ผ่านมีเงื่อนไข', na: 'N/A', pending: 'รอตรวจ' };",
  "  var severityLabel = { critical: 'วิกฤต', major: 'สำคัญ', minor: 'เล็กน้อย' };",
  '  var rows = [];',
  '  var no = 0;',
  '  if (items.length === 0) {',
  '    no = 1;',
  '    rows.push(',
  "      '<tr>' +",
  "      '<td>1</td>' +",
  "      '<td>' + escapeHtml(u.unitNumber || '') + '</td>' +",
  "      '<td>' + escapeHtml(u.projectName || u.project || '') + '</td>' +",
  "      '<td>' + escapeHtml(u.building || '') + '</td>' +",
  "      '<td>' + escapeHtml(String(u.floor || '')) + '</td>' +",
  "      '<td>' + escapeHtml(insp.inspectedBy || '') + '</td>' +",
  "      '<td>' + escapeHtml(insp.ownerName || '') + '</td>' +",
  "      '<td>' + escapeHtml(String(insp.round || '')) + '</td>' +",
  "      '<td colspan=\"9\" style=\"color:#94a3b8;font-style:italic\">ยังไม่มีรายการตรวจ</td>' +",
  "      '<td>' + (resultLabel[insp.overallResult] || insp.overallResult || '') + '</td>' +",
  "      '<td>' + (insp.isFinal ? 'เสร็จสิ้น' : (insp.workflowStatus || '')) + '</td>' +",
  "      '</tr>'",
  '    );',
  '  } else {',
  '    items.forEach(function(item) {',
  '      no += 1;',
  '      var itemResult = item.result || item.status || "pending";',
  '      var photos = (item.photos || []).slice(0, 5);',
  '      var photoLinks = photos.map(function(ph) {',
  '        var url = ph.downloadUrl || ph.url || "";',
  "        return url ? '<a href=\"' + url + '\">รูป ' + photos.indexOf(ph)+1 + '</a>' : '';",
  '      }).filter(Boolean).join("<br>");',
  '      rows.push(',
  "        '<tr>' +",
  "        '<td>' + no + '</td>' +",
  "        '<td>' + escapeHtml(u.unitNumber || '') + '</td>' +",
  "        '<td>' + escapeHtml(u.projectName || u.project || '') + '</td>' +",
  "        '<td>' + escapeHtml(u.building || '') + '</td>' +",
  "        '<td>' + escapeHtml(String(u.floor || '')) + '</td>' +",
  "        '<td>' + escapeHtml(insp.inspectedBy || '') + '</td>' +",
  "        '<td>' + escapeHtml(insp.ownerName || '') + '</td>' +",
  "        '<td>' + escapeHtml(String(insp.round || '')) + '</td>' +",
  "        '<td>' + escapeHtml(item.category || '') + '</td>' +",
  "        '<td>' + escapeHtml(item.name || '') + '</td>' +",
  "        '<td>' + (item.isCustom ? 'ใช่' : '') + '</td>' +",
  '        \'<td class="result-\' + escapeHtml(itemResult) + \'">\' + (resultLabel[itemResult] || itemResult) + \'</td>\' +',
  "        '<td>' + (itemResult === 'fail' ? (severityLabel[item.severity] || item.severity || '') : '') + '</td>' +",
  "        '<td>' + escapeHtml(item.note || '') + '</td>' +",
  "        '<td>' + (item.forcedPass ? 'ใช่' : '') + '</td>' +",
  "        '<td>' + escapeHtml(item.forcePassReason || '') + '</td>' +",
  "        '<td>' + photoLinks + '</td>' +",
  "        '<td>' + (resultLabel[insp.overallResult] || insp.overallResult || '') + '</td>' +",
  "        '<td>' + (insp.isFinal ? 'เสร็จสิ้น' : (insp.workflowStatus || '')) + '</td>' +",
  "        '</tr>'",
  '      );',
  '    });',
  '  }',
  "  var dateStr = new Date().toLocaleString('th-TH');",
  '  var html = \'<!DOCTYPE html><html><head><meta charset="UTF-8"><style>\' +',
  "    'body{font-family:Sarabun,Arial,sans-serif;font-size:12px}' +",
  "    'table{border-collapse:collapse;width:100%}' +",
  "    'th{background:#1e3a8a;color:#fff;font-weight:700;border:1px solid #cbd5e1;padding:6px 8px;text-align:left;white-space:nowrap}' +",
  "    'td{border:1px solid #cbd5e1;padding:5px 7px;vertical-align:top}' +",
  "    'tr:nth-child(even){background:#f8fafc}' +",
  "    '.title{font-size:16px;font-weight:800;color:#1e3a8a;margin-bottom:4px}' +",
  "    '.meta{color:#64748b;margin-bottom:10px;font-size:11px}' +",
  "    '.result-pass{background:#dcfce7;color:#15803d;font-weight:700}' +",
  "    '.result-fail{background:#fee2e2;color:#dc2626;font-weight:700}' +",
  "    '.result-conditional_pass{background:#fef9c3;color:#92400e;font-weight:700}' +",
  "    '.result-na{color:#64748b;font-weight:700}' +",
  "    '.result-pending{background:#fef3c7;color:#d97706;font-weight:700}' +",
  "    'a{color:#2563eb;text-decoration:underline}' +",
  "    '</style></head><body>' +",
  "    '<div class=\"title\">รายงานการตรวจรับมอบห้อง — Ananda Retail</div>' +",
  "    '<div class=\"meta\">ห้อง: ' + escapeHtml(u.unitNumber || '-') + ' | โครงการ: ' + escapeHtml(u.projectName || u.project || '-') + ' | ส่งออกเมื่อ: ' + dateStr + '</div>' +",
  "    '<table><thead><tr>' +",
  "    '<th>#</th><th>ห้อง/Unit</th><th>โครงการ</th><th>อาคาร</th><th>ชั้น</th>' +",
  "    '<th>ผู้ตรวจ</th><th>ผู้รับมอบ</th><th>รอบ</th>' +",
  "    '<th>หมวดหมู่</th><th>รายการตรวจ</th><th>Custom</th><th>ผล</th><th>ระดับ</th>' +",
  "    '<th>หมายเหตุ</th><th>Force Pass</th><th>เหตุผล Force Pass</th><th>รูปภาพ/Links</th>' +",
  "    '<th>ผลรวม</th><th>สถานะ</th>' +",
  "    '</tr></thead>' +",
  "    '<tbody>' + rows.join('') + '</tbody>' +",
  "    '</table></body></html>';",
  "  var bom = '\\uFEFF';",
  "  var blob = new Blob([bom + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });",
  '  var url = URL.createObjectURL(blob);',
  "  var a = document.createElement('a');",
  '  a.href = url;',
  "  var fname = 'รายงานตรวจ_' + escapeHtml(u.unitNumber || 'unit') + '_' + new Date().toISOString().split('T')[0] + '.xls';",
  '  a.download = fname;',
  "  document.body.appendChild(a);",
  '  a.click();',
  "  document.body.removeChild(a);",
  '  URL.revokeObjectURL(url);',
  "  showToast('ส่งออก Excel สำเร็จ (' + no + ' รายการ)');",
  '}',
  ''
].join('\n');

inspSrc = inspSrc.slice(0, insertAt) + EXPORT_FN + inspSrc.slice(insertAt);
console.log('FIX-3A: exportThisInspection() function added to inspect.html');

// ════════════════════════════════════════════════════════════════════════
// FIX 3B: Add Export button to inspect.html bottom-nav
// ════════════════════════════════════════════════════════════════════════
// Find the bottom-nav in inspect.html and add export button
const INSP_NAV_PRINT_BTN = [
  'onclick="printOrShare()"',
  'title="Print / Save PDF"'
].join(' ');

// Find the print button in the bottom sticky bar
const printBtnIdx = inspSrc.indexOf("onclick=\"printOrShare()\" title=\"Print");
if (printBtnIdx === -1) {
  console.warn('WARN-3B: Print button in sticky-bar not found — skipping export button injection');
} else {
  // Find the closing </button> for the print button
  const afterPrint = inspSrc.indexOf('</button>', printBtnIdx);
  const EXPORT_BTN = '\n    <button class="btn btn-white btn-sm" onclick="exportThisInspection()" title="Export Excel">📥<span class="btn-lbl"> Excel</span></button>';
  // Insert after the print button
  inspSrc = inspSrc.slice(0, afterPrint + 9) + EXPORT_BTN + inspSrc.slice(afterPrint + 9);
  console.log('FIX-3B: Export Excel button added to inspect.html sticky toolbar');
}

// ════════════════════════════════════════════════════════════════════════
// FIX 4: openSignOff — change English error to Thai, soften workflow gate
//         Allow sign-off from 'draft' mode too (with auto-submit prompt)
// ════════════════════════════════════════════════════════════════════════
const OSO_MARKER = 'function openSignOff()';
const osoStart = inspSrc.indexOf(OSO_MARKER);
const osoEnd = findFnEnd(inspSrc, osoStart);

const NEW_OPEN_SIGN_OFF = [
  'function openSignOff() {',
  '  if (!inspection) {',
  "    return showToast('ยังไม่ได้โหลดข้อมูลการตรวจ', 'error');",
  '  }',
  "  if (inspection.workflowStatus === 'final') {",
  "    return showToast('การตรวจนี้เสร็จสิ้นและลงนามแล้ว', 'error');",
  '  }',
  "  if (inspection.workflowStatus === 'draft') {",
  "    if (!confirm('การตรวจยังไม่ได้ Submit \\n\\nต้อง Submit ก่อนจึงลงนามได้ \\n\\nกด Submit แล้วลงนาม ?')) {",
  '      return;',
  '    }',
  "    submitInspection && submitInspection().then(function() { _openSignOffDialog(); }).catch(function(e) { showToast('ไม่สามารถ Submit ได้: ' + (e.message || e), 'error'); });",
  '    return;',
  '  }',
  '  _openSignOffDialog();',
  '}',
  '',
  'function _openSignOffDialog() {',
  "  document.getElementById('soStaffName').value = inspection.inspectedBy || '';",
  "  document.getElementById('soOwnerName').value = inspection.ownerName || '';",
  "  document.getElementById('soAcceptedResult').value = inspection.overallResult !== 'pending' ? inspection.overallResult : '';",
  "  clearSignatureAndPreview('all');",
  '  resetWitnesses();',
  "  document.getElementById('signOffOverlay').classList.add('active');",
  '}'
].join('\n');

inspSrc = inspSrc.slice(0, osoStart) + NEW_OPEN_SIGN_OFF + inspSrc.slice(osoEnd);
console.log('FIX-4: openSignOff Thai messages + draft flow added');

// ════════════════════════════════════════════════════════════════════════
// FIX 5: Show signOffBtn also in 'draft' mode (not only 'submitted')
// ════════════════════════════════════════════════════════════════════════
const OLD_SIGNOFFBTN_HIDE = "document.getElementById('signOffBtn').style.display   = isSubmitted ? '' : 'none';";
const NEW_SIGNOFFBTN_HIDE = "document.getElementById('signOffBtn').style.display   = (inspection && inspection.workflowStatus !== 'final') ? '' : 'none';";
if (inspSrc.includes(OLD_SIGNOFFBTN_HIDE)) {
  inspSrc = inspSrc.replace(OLD_SIGNOFFBTN_HIDE, NEW_SIGNOFFBTN_HIDE);
  console.log('FIX-5: signOffBtn now visible for draft + submitted (not final)');
} else {
  console.warn('WARN-5: signOffBtn hide condition not found — skipping');
}

// ════════════════════════════════════════════════════════════════════════
// SAVE inspect.html
// ════════════════════════════════════════════════════════════════════════
fs.writeFileSync(inspPath, inspSrc, 'utf8');
console.log('\ninspect.html saved — size:', inspSrc.length, 'bytes');
console.log('Done. Run: node scripts/audit_bugs.js && node scripts/audit_bugs2.js && node tests/code-quality-checks.js');
