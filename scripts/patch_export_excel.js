// patch_export_excel.js
// Rewrites the exportExcel function in dashboard.html with:
//  - _fInspections / _fRooms filter-awareness
//  - Thai column headers and labels
//  - Empty-data guard (toast + early return)
//  - Export button in bottom-nav
// Run: node scripts/patch_export_excel.js

'use strict';
const fs = require('fs');
const path = require('path');
const dashPath = path.join(__dirname, '..', 'dashboard.html');

let src = fs.readFileSync(dashPath, 'utf8');

// ── 1. Add Export button to bottom-nav ─────────────────────────────────
const OLD_NAV = `<nav class="bottom-nav">
  <div class="bn-inner">
    <button class="bn-item" onclick="location.href='index.html'">
      <span class="icon">🏠</span>ห้อง
    </button>
    <button class="bn-item active" onclick="location.href='dashboard.html'">
      <span class="icon">📊</span>Dashboard
    </button>
    <button class="bn-item" onclick="location.href='manager.html'">
      <span class="icon">🔐</span>Manager
    </button>
  </div>
</nav>`;

const NEW_NAV = `<nav class="bottom-nav">
  <div class="bn-inner">
    <button class="bn-item" onclick="location.href='index.html'">
      <span class="icon">🏠</span>ห้อง
    </button>
    <button class="bn-item active" onclick="location.href='dashboard.html'">
      <span class="icon">📊</span>Dashboard
    </button>
    <button class="bn-item" onclick="exportExcel()">
      <span class="icon">📥</span>Export
    </button>
    <button class="bn-item" onclick="location.href='manager.html'">
      <span class="icon">🔐</span>Manager
    </button>
  </div>
</nav>`;

if (src.includes(OLD_NAV)) {
  src = src.replace(OLD_NAV, NEW_NAV);
  console.log('✅ bottom-nav: Export button added');
} else {
  console.warn('⚠️  bottom-nav: exact match not found — skipping nav patch');
}

// ── 2. Replace exportExcel function ────────────────────────────────────
// Find function start and matching closing brace
const FN_MARKER = 'function exportExcel()';
const fnStart = src.indexOf(FN_MARKER);
if (fnStart === -1) { console.error('❌ exportExcel not found'); process.exit(1); }

// Walk forward to find the matching closing brace
let depth = 0, i = fnStart, fnEnd = -1;
while (i < src.length) {
  if (src[i] === '{') depth++;
  else if (src[i] === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
  i++;
}
if (fnEnd === -1) { console.error('❌ could not find closing brace'); process.exit(1); }

const NEW_FN = `function exportExcel() {
  // Use active dashboard filter; fall back to full dataset if filter is empty
  const inspList = (_fInspections && _fInspections.length) ? _fInspections : allInspections;
  const roomList = (_fRooms && _fRooms.length) ? _fRooms : allRooms;

  if (!inspList.length) {
    showToast('ไม่มีข้อมูลการตรวจที่จะ Export', 'error');
    return;
  }

  const resultLabel = {
    pass: 'ผ่าน', fail: 'ไม่ผ่าน',
    conditional_pass: 'ผ่านมีเงื่อนไข', na: 'N/A', pending: 'รอตรวจ'
  };
  const severityLabel = { critical: 'วิกฤต', major: 'สำคัญ', minor: 'เล็กน้อย' };
  const rows = [];
  let no = 0;

  inspList.forEach(function(insp) {
    const unit = roomList.find(function(r) { return r.id === (insp.unitId || insp.roomId); })
               || allRooms.find(function(r) { return r.id === (insp.unitId || insp.roomId); })
               || {};
    const items = insp.items || [];
    if (items.length === 0) {
      no += 1;
      rows.push(
        '<tr>' +
        '<td>' + no + '</td>' +
        '<td>' + escapeHtml(unit.unitNumber || '') + '</td>' +
        '<td>' + escapeHtml(unit.project || unit.projectName || '') + '</td>' +
        '<td>' + escapeHtml(unit.building || '') + '</td>' +
        '<td>' + escapeHtml(String(unit.floor || '')) + '</td>' +
        '<td>' + escapeHtml(insp.inspectedBy || '') + '</td>' +
        '<td>' + escapeHtml(insp.ownerName || '') + '</td>' +
        '<td>' + escapeHtml(excelDateValue(insp.inspectedAt)) + '</td>' +
        '<td>' + escapeHtml(String(insp.round || '')) + '</td>' +
        '<td colspan="9" style="color:#94a3b8;font-style:italic">ยังไม่มีรายการตรวจ</td>' +
        '<td>' + (resultLabel[insp.overallResult] || insp.overallResult || '') + '</td>' +
        '<td>' + (insp.isFinal ? 'เสร็จสิ้น' : (insp.workflowStatus || '')) + '</td>' +
        '</tr>'
      );
      return;
    }
    items.forEach(function(item) {
      no += 1;
      const photos = (item.photos || []).slice(0, 5);
      const itemResult = item.result || item.status || 'pending';
      rows.push(
        '<tr>' +
        '<td>' + no + '</td>' +
        '<td>' + escapeHtml(unit.unitNumber || '') + '</td>' +
        '<td>' + escapeHtml(unit.project || unit.projectName || '') + '</td>' +
        '<td>' + escapeHtml(unit.building || '') + '</td>' +
        '<td>' + escapeHtml(String(unit.floor || '')) + '</td>' +
        '<td>' + escapeHtml(insp.inspectedBy || '') + '</td>' +
        '<td>' + escapeHtml(insp.ownerName || '') + '</td>' +
        '<td>' + escapeHtml(excelDateValue(insp.inspectedAt)) + '</td>' +
        '<td>' + escapeHtml(String(insp.round || '')) + '</td>' +
        '<td>' + escapeHtml(item.category || '') + '</td>' +
        '<td>' + escapeHtml(item.name || '') + '</td>' +
        '<td>' + (item.isCustom ? 'ใช่' : '') + '</td>' +
        '<td class="result-' + escapeHtml(itemResult) + '">' + (resultLabel[itemResult] || itemResult) + '</td>' +
        '<td>' + (itemResult === 'fail' ? (severityLabel[item.severity] || item.severity || '') : '') + '</td>' +
        '<td>' + escapeHtml(item.note || '') + '</td>' +
        '<td>' + (item.forcedPass ? 'ใช่' : '') + '</td>' +
        '<td>' + escapeHtml(item.forcePassReason || '') + '</td>' +
        '<td>' + photos.map(excelPhotoLink).join('<br>') + '</td>' +
        '<td>' + (resultLabel[insp.overallResult] || insp.overallResult || '') + '</td>' +
        '<td>' + (insp.isFinal ? 'เสร็จสิ้น' : (insp.workflowStatus || '')) + '</td>' +
        '</tr>'
      );
    });
  });

  var dateStr = new Date().toLocaleString('th-TH');
  var filterNote = (_fInspections && _fInspections.length && _fInspections.length < allInspections.length)
    ? ' | กรองข้อมูล: ' + inspList.length + ' จาก ' + allInspections.length + ' การตรวจ' : '';

  var emptyRow = '<tr><td colspan="20" style="text-align:center;color:#94a3b8">ไม่พบข้อมูลการตรวจ</td></tr>';
  var html = '<!DOCTYPE html>' +
    '<html><head><meta charset="UTF-8"><style>' +
    'body{font-family:Sarabun,Arial,sans-serif;font-size:12px}' +
    'table{border-collapse:collapse;width:100%}' +
    'th{background:#1e3a8a;color:#fff;font-weight:700;border:1px solid #cbd5e1;padding:6px 8px;text-align:left;white-space:nowrap}' +
    'td{border:1px solid #cbd5e1;padding:5px 7px;vertical-align:top}' +
    'tr:nth-child(even){background:#f8fafc}' +
    '.title{font-size:16px;font-weight:800;color:#1e3a8a;margin-bottom:4px}' +
    '.meta{color:#64748b;margin-bottom:10px;font-size:11px}' +
    '.result-pass{background:#dcfce7;color:#15803d;font-weight:700}' +
    '.result-fail{background:#fee2e2;color:#dc2626;font-weight:700}' +
    '.result-conditional_pass{background:#fef9c3;color:#92400e;font-weight:700}' +
    '.result-na{color:#64748b;font-weight:700}' +
    '.result-pending{background:#fef3c7;color:#d97706;font-weight:700}' +
    'a{color:#2563eb;text-decoration:underline}' +
    '</style></head><body>' +
    '<div class="title">รายงานการตรวจรับมอบห้อง — Ananda Retail</div>' +
    '<div class="meta">ส่งออกเมื่อ: ' + dateStr + filterNote + ' | หนึ่งแถวต่อรายการตรวจ</div>' +
    '<table><thead><tr>' +
    '<th>#</th><th>ห้อง/Unit</th><th>โครงการ</th><th>อาคาร</th><th>ชั้น</th>' +
    '<th>ผู้ตรวจ</th><th>ผู้รับมอบ</th><th>วันที่ตรวจ</th><th>รอบ</th>' +
    '<th>หมวดหมู่</th><th>รายการตรวจ</th><th>Custom</th><th>ผลการตรวจ</th><th>ระดับ</th>' +
    '<th>หมายเหตุ</th><th>Force Pass</th><th>เหตุผล Force Pass</th><th>รูปภาพ/Links</th>' +
    '<th>ผลรวม</th><th>สถานะ</th>' +
    '</tr></thead>' +
    '<tbody>' + (rows.join('') || emptyRow) + '</tbody>' +
    '</table></body></html>';

  var bom = '﻿';
  var blob = new Blob([bom + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  var url  = URL.createObjectURL(blob);
  var a    = document.createElement('a');
  a.href = url;
  a.download = 'รายงานตรวจรับมอบ_' + new Date().toISOString().split('T')[0] + '.xls';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('ส่งออก Excel สำเร็จ (' + no + ' รายการ)');
}`;

src = src.slice(0, fnStart) + NEW_FN + src.slice(fnEnd);
fs.writeFileSync(dashPath, src, 'utf8');
console.log('✅ exportExcel replaced (' + NEW_FN.length + ' chars)');
console.log('Done. Verify with: node tests/code-quality-checks.js');
