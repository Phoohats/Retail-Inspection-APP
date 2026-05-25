// Excel export module for inspect.html. Kept as a classic script so legacy onclick handlers can call exportThisInspection().
// Dependencies are resolved at click time from inspect.html globals: inspection, currentUnit, collectMeta, categoryName, escapeHtml, printDateValue, showToast.

// ── Export current inspection to Excel (HTML-Blob) ──────────────
function exportThisInspection() {
  collectMeta();
  const insp = inspection || {};
  const u = currentUnit || {};
  const items = Array.isArray(insp.items) ? insp.items : [];
  if (!items.length && !insp.id) {
    showToast('ไม่มีข้อมูลการตรวจที่จะ Export', 'error');
    return;
  }

  var resultLabel = { pass: 'ผ่าน', fail: 'ไม่ผ่าน', conditional_pass: 'ผ่านมีเงื่อนไข', na: 'N/A', pending: 'รอตรวจ' };
  var statusLabel  = { draft: 'ร่าง', submitted: 'ส่งตรวจแล้ว', final: 'เสร็จสิ้น', signed: 'เสร็จสิ้น' };
  var severityLabel = { critical: 'วิกฤต', major: 'สำคัญ', minor: 'เล็กน้อย' };
  var excelBrand = (window.AnvBranding && window.AnvBranding.read()) || {};
  var brandPrimary   = excelBrand.primary || '#2C7D7B';
  var brandSecondary = excelBrand.secondary || '#0D1D3D';
  var brandGold      = excelBrand.gold || '#D4AF37';
  var brandName      = (excelBrand.companyNameEn || 'PiChang Inspect').toUpperCase();
  var brandSubtitle  = excelBrand.subtitle || 'by BuildFlow';
  var footerText = (window.AnvBranding && window.AnvBranding.renderTemplate)
    ? window.AnvBranding.renderTemplate(excelBrand.footerText || '{companyNameEn} · {subtitle}', window.AnvBranding.templateContext(excelBrand, { documentId: insp.id || '-' }))
    : (brandName + ' · ' + brandSubtitle);
  var dateStr = new Date().toLocaleString('th-TH');

  var pass = items.filter(function(i) { return (i.result || i.status) === 'pass'; }).length;
  var fail = items.filter(function(i) { return (i.result || i.status) === 'fail'; }).length;
  var na = items.filter(function(i) { return (i.result || i.status) === 'na'; }).length;
  var pending = items.filter(function(i) { var r = i.result || i.status || 'pending'; return r === 'pending'; }).length;

  function resultText(value) { return resultLabel[value] || value || ''; }
  function safeDate(value) { return value ? escapeHtml(printDateValue(value) || value) : ''; }
  function photoLinks(item) {
    return (item.photos || []).slice(0, 4).map(function(ph, idx) {
      var url = ph && (ph.downloadUrl || ph.url || '');
      return url ? '<a href="' + escapeHtml(url) + '">รูป ' + (idx + 1) + '</a>' : '';
    }).filter(Boolean).join('<br>');
  }

  var signatures = (window.InspectionSignatures && typeof window.InspectionSignatures.collect === 'function')
    ? window.InspectionSignatures.collect(insp)
    : { staff: {}, owner: {}, witnesses: [] };
  function excelSignatureCell(sig) {
    var ref = sig && sig.ref ? String(sig.ref) : '';
    if (!ref) return '<span class="muted">-</span>';
    var safe = escapeHtml(ref);
    return '<img src="' + safe + '" style="max-width:170px;max-height:58px;object-fit:contain;display:block;margin-bottom:4px">' +
      '<a href="' + safe + '">เปิดลายเซ็น</a>';
  }
  function excelSignatureRows() {
    var allSigs = [
      { label: 'ผู้ส่งมอบ / Staff', data: signatures.staff || {} },
      { label: 'ผู้รับมอบ / Owner', data: signatures.owner || {} }
    ].concat((signatures.witnesses || []).map(function(w, idx) {
      return { label: 'ผู้ตรวจสอบร่วม / Witness ' + (idx + 1), data: w || {} };
    }));
    return allSigs.map(function(entry) {
      var sig = entry.data || {};
      return '<tr>' +
        '<td class="role">' + escapeHtml(entry.label) + '</td>' +
        '<td>' + escapeHtml(sig.name || '-') + '</td>' +
        '<td>' + escapeHtml(sig.organization || '-') + '</td>' +
        '<td>' + safeDate(sig.signedAt) + '</td>' +
        '<td>' + excelSignatureCell(sig) + '</td>' +
        '</tr>';
    }).join('');
  }

  var itemRows = items.length ? items.map(function(item, idx) {
    var itemResult = item.result || item.status || 'pending';
    return '<tr>' +
      '<td class="center">' + (idx + 1) + '</td>' +
      '<td>' + escapeHtml(categoryName(item.category) || item.category || '-') + '</td>' +
      '<td class="item-name">' + escapeHtml(item.name || '-') + '</td>' +
      '<td class="result-' + escapeHtml(itemResult) + '">' + escapeHtml(resultText(itemResult)) + '</td>' +
      '<td>' + escapeHtml(itemResult === 'fail' ? (severityLabel[item.severity] || item.severity || '-') : '-') + '</td>' +
      '<td>' + escapeHtml(item.note || '') + '</td>' +
      '<td>' + (item.forcedPass ? escapeHtml(item.forcePassReason || 'Force pass') : '') + '</td>' +
      '<td>' + (photoLinks(item) || '<span class="muted">ไม่มีภาพ</span>') + '</td>' +
      '</tr>';
  }).join('') : '<tr><td class="center">1</td><td colspan="7" class="muted">ยังไม่มีรายการตรวจ</td></tr>';

  var html = '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">' +
    '<head><meta charset="UTF-8">' +
    '<!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet>' +
    '<x:Name>Inspection</x:Name><x:WorksheetOptions><x:Print><x:ValidPrinterInfo/><x:PaperSizeIndex>9</x:PaperSizeIndex><x:HorizontalResolution>600</x:HorizontalResolution><x:VerticalResolution>600</x:VerticalResolution></x:Print>' +
    '<x:DisplayGridlines>False</x:DisplayGridlines></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->' +
    '<style>' +
    '@page{margin:.35in;mso-page-orientation:landscape}' +
    'body{font-family:Sarabun,Calibri,Arial,sans-serif;font-size:11px;color:#111827;background:#fff}' +
    'table{border-collapse:collapse;width:100%;mso-table-lspace:0;mso-table-rspace:0;margin:0 0 12px 0;table-layout:fixed}' +
    'th{background:#EAF4F2;color:' + brandSecondary + ';font-weight:700;border:1px solid #BFD8D4;border-bottom:2px solid ' + brandPrimary + ';padding:7px 8px;text-align:left;white-space:normal}' +
    'td{border:1px solid #D7E5E2;padding:6px 8px;vertical-align:top;color:#111827;background:#fff;white-space:normal}' +
    'tr:nth-child(even) td{background:#FAFBFC}' +
    '.sheet{max-width:1180px}' +
    '.title{font-size:20px;font-weight:800;color:' + brandSecondary + ';letter-spacing:1px;margin:0}' +
    '.subtitle{font-size:10px;color:#64748b;letter-spacing:.8px;text-transform:uppercase;margin:2px 0 8px}' +
    '.report-title{font-size:13px;font-weight:700;color:' + brandPrimary + ';margin:2px 0 8px}' +
    '.brand-line{height:4px;background:' + brandPrimary + ';border-right:130px solid ' + brandGold + ';margin:0 0 12px}' +
    '.meta-table td:nth-child(odd){background:#F1F8F6;color:' + brandSecondary + ';font-weight:700;width:16%}' +
    '.summary td{font-weight:700;text-align:center;border-color:#E2E8F0}' +
    '.summary .pass{color:#15803d}.summary .fail{color:#dc2626}.summary .na{color:#475569}.summary .pending{color:#d97706}' +
    '.center{text-align:center}.muted{color:#94a3b8}.role{font-weight:700;color:' + brandSecondary + '}.item-name{font-weight:600}' +
    '.result-pass{background:#E8F5E9!important;color:#15803d;font-weight:800;text-align:center}' +
    '.result-fail{background:#FDECEC!important;color:#C62828;font-weight:800;text-align:center}' +
    '.result-conditional_pass{background:#FFF4E0!important;color:#C06A00;font-weight:800;text-align:center}' +
    '.result-na{background:#F1F3F4!important;color:#5F6368;font-weight:800;text-align:center}' +
    '.result-pending{background:#FFF4E0!important;color:#C06A00;font-weight:800;text-align:center}' +
    '.section-title{font-size:13px;font-weight:800;color:' + brandSecondary + ';margin:14px 0 6px}' +
    '.footer{font-size:10px;color:#64748b;border-top:1px solid #D7E5E2;padding-top:8px;margin-top:12px}' +
    'a{color:' + brandPrimary + ';text-decoration:underline}' +
    '</style></head><body><div class="sheet">' +
    '<div class="title">' + escapeHtml(brandName) + '</div>' +
    '<div class="subtitle">' + escapeHtml(brandSubtitle) + '</div>' +
    '<div class="report-title">รายงานการตรวจรับมอบห้อง · Unit Handover Inspection Report</div>' +
    '<div class="brand-line"></div>' +
    '<table class="meta-table"><tbody>' +
    '<tr><td>หน่วย / Unit</td><td>' + escapeHtml(u.unitNumber || '-') + '</td><td>โครงการ</td><td>' + escapeHtml(u.projectName || u.project || '-') + '</td></tr>' +
    '<tr><td>ผู้ตรวจ</td><td>' + escapeHtml(insp.inspectedBy || '-') + '</td><td>วันที่ตรวจ</td><td>' + safeDate(insp.inspectedAt) + '</td></tr>' +
    '<tr><td>ผู้รับมอบ</td><td>' + escapeHtml(insp.ownerName || '-') + '</td><td>รอบ / สถานะ</td><td>' + escapeHtml(String(insp.round || 1)) + ' / ' + escapeHtml(statusLabel[insp.workflowStatus] || insp.workflowStatus || '-') + '</td></tr>' +
    '<tr><td>เลขเอกสาร</td><td>' + escapeHtml(insp.id || '-') + '</td><td>ส่งออกเมื่อ</td><td>' + escapeHtml(dateStr) + '</td></tr>' +
    '</tbody></table>' +
    '<table class="summary"><tbody><tr><td>รวม ' + items.length + ' รายการ</td><td class="pass">Pass ' + pass + '</td><td class="fail">Fail ' + fail + '</td><td class="na">N/A ' + na + '</td><td class="pending">Pending ' + pending + '</td></tr></tbody></table>' +
    '<div class="section-title">Checklist</div>' +
    '<table><colgroup><col style="width:5%"><col style="width:16%"><col style="width:28%"><col style="width:10%"><col style="width:10%"><col style="width:15%"><col style="width:10%"><col style="width:12%"></colgroup>' +
    '<thead><tr><th>#</th><th>หมวด</th><th>รายการ</th><th>ผล</th><th>ระดับ</th><th>หมายเหตุ</th><th>Force Pass</th><th>ภาพ/Links</th></tr></thead><tbody>' + itemRows + '</tbody></table>' +
    '<div class="section-title">ลายเซ็น / Signatures</div>' +
    '<table><thead><tr><th>บทบาท</th><th>ชื่อ</th><th>หน่วยงาน</th><th>วันที่ลงนาม</th><th>ลายเซ็น</th></tr></thead><tbody>' + excelSignatureRows() + '</tbody></table>' +
    '<div class="footer">' + escapeHtml(footerText) + ' · Doc ' + escapeHtml(insp.id || '-') + '</div>' +
    '</div></body></html>';

  var bom = '\uFEFF';
  var blob = new Blob([bom + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = 'inspection_' + String(u.unitNumber || 'unit').replace(/[^a-z0-9_-]+/gi, '_') + '_' + new Date().toISOString().split('T')[0] + '.xls';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('ส่งออก Excel สำเร็จ (' + items.length + ' รายการ)');
}
