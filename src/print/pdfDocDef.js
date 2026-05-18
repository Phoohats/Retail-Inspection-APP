'use strict';
// ============================================================
//  pdfDocDef.js
//  Pure builder of a pdfmake document-definition object from
//  an inspection + unit + an image-map (cloud URL → dataUrl).
//
//  Public API:
//    buildDocDefinition(inspection, unit, imageMap, opts) -> docDef
//      • imageMap: Map<url, dataUrl|null>
//      • opts.todayText:  optional pre-formatted Thai date
//      • opts.fontFamily: 'Sarabun' (default) | 'Roboto'
//
//  Design:
//    • No DOM access — keeps unit-testable.
//    • All photo slots fall through to a "upload pending" stub
//      when their cloud URL is missing or imageMap entry is null.
//    • Layout uses Sarabun by default (matches screen UI font).
//    • Sizes tuned for A4 — 11pt body, 9.5pt table, 16pt header,
//      photo cells 80×60 (4:3 aspect, ~2 photos per row in cell).
// ============================================================

(function (root) {

  const DEFAULT_FONT = 'Sarabun';

  function _esc(s) { return (s == null ? '' : String(s)); }

  function _resultLabel(r) {
    return r === 'pass' ? 'PASS'
      : r === 'fail' ? 'FAIL'
      : r === 'na' ? 'N/A'
      : 'PENDING';
  }

  function _resultColor(r) {
    return r === 'pass' ? '#15803d'
      : r === 'fail' ? '#dc2626'
      : r === 'na' ? '#64748b'
      : '#d97706';
  }

  function _stageLabel(s) {
    return s === 'before' ? 'ก่อนรับมอบ'
      : s === 'after' ? 'หลังรับมอบ'
      : s === 'movein' ? 'เข้าอยู่'
      : (s || '-');
  }

  // Photo cell — 80 wide × 60 tall is large enough to recognise the
  // subject but still fits 2 per row in a 170pt table cell.
  // Three states:
  //   1. cached  → embed image
  //   2. cloud URL exists but imageMap.get() returned null
  //      → cloud-fetch failed (CORS / network / token revoked).
  //        Render an orange "image unavailable / CORS blocked"
  //        placeholder so users don't confuse it with a still-uploading
  //        photo.
  //   3. no cloud URL at all (photo.pendingUpload / uploadFailed / no
  //      storagePath) → genuine "upload pending" — yellow placeholder.
  function _photoCell(photo, imageMap) {
    const cloudUrl = photo && (photo.downloadUrl || photo.url);
    const isCloudUrl = typeof cloudUrl === 'string' && /^https?:\/\//i.test(cloudUrl);
    const cached = isCloudUrl && imageMap && imageMap.get(cloudUrl);
    if (cached) {
      return { image: cached, width: 80, height: 60, margin: [0, 0, 4, 4] };
    }
    // Distinguish (2) cloud-fetch-failed from (3) genuine pending upload
    const fetchFailed = isCloudUrl && imageMap && imageMap.has(cloudUrl) && imageMap.get(cloudUrl) == null;
    if (fetchFailed) {
      return {
        table: {
          widths: [76],
          body: [[{ text: 'image\nunavailable', alignment: 'center', fontSize: 8, color: '#9a3412' }]]
        },
        layout: {
          hLineColor: () => '#fb923c',
          vLineColor: () => '#fb923c',
          fillColor: () => '#fff7ed',
          paddingTop: () => 18, paddingBottom: () => 18
        },
        width: 80,
        margin: [0, 0, 4, 4]
      };
    }
    // Genuine upload-pending — no cloud URL at all
    return {
      table: {
        widths: [76],
        body: [[{ text: 'upload\npending', alignment: 'center', fontSize: 8, color: '#b45309' }]]
      },
      layout: {
        hLineColor: () => '#facc15',
        vLineColor: () => '#facc15',
        fillColor: () => '#fffbeb',
        paddingTop: () => 18, paddingBottom: () => 18
      },
      width: 80,
      margin: [0, 0, 4, 4]
    };
  }

  // Wrap photos into rows of two so the cell stays under its column
  // width (170pt). columnGap 4 + 2 × 80 = 164 fits.
  function _photoRow(item, imageMap) {
    const photos = (item.photos || []);
    if (!photos.length) return { text: 'ไม่มีภาพ', italics: true, color: '#999', fontSize: 9 };
    const rows = [];
    for (let i = 0; i < photos.length; i += 2) {
      const a = _photoCell(photos[i], imageMap);
      const b = (i + 1 < photos.length) ? _photoCell(photos[i + 1], imageMap) : { text: '' };
      rows.push({ columns: [a, b], columnGap: 4, margin: [0, 0, 0, 2] });
    }
    return { stack: rows };
  }

  function _itemRow(no, item, imageMap) {
    const r = item.result || item.status || 'pending';
    return [
      { text: String(no), alignment: 'center' },
      { text: _esc(item.name) },
      { text: _resultLabel(r), color: _resultColor(r), bold: true, alignment: 'center' },
      { text: _esc(item.severity || (r === 'fail' ? 'minor' : '-')), alignment: 'center', fontSize: 9 },
      { text: _esc(item.note), fontSize: 9 },
      _photoRow(item, imageMap)
    ];
  }

  function _categoryHeaderRow(catName) {
    return [{ text: _esc(catName), colSpan: 6, fillColor: '#dbeafe', bold: true, color: '#1e40af', margin: [4, 4, 4, 4], fontSize: 10 }, '', '', '', '', ''];
  }

  // Resolve a signature reference (URL or data URL) to its embeddable
  // form. The inspection stores signatures as either:
  //   • <role>SignatureUrl  — uploaded Firebase Storage URL (preferred)
  //   • <role>SignatureDataUrl — base64 dataUrl (fallback if Storage failed)
  // We accept BOTH here so a sign-off that never made it to Storage still
  // appears in the PDF.
  function _resolveSignature(insp, role) {
    if (!insp) return '';
    if (root.InspectionSignatures && typeof root.InspectionSignatures.collect === 'function') {
      const collected = root.InspectionSignatures.collect(insp);
      return (collected[role] && collected[role].ref) || '';
    }
    const sign = insp.sign || {};
    // Current schema: sign-off writes nested inspection.sign.*.
    const nestedUrl = sign[role + 'SignatureUrl'] || '';
    if (nestedUrl) return nestedUrl;
    const nestedData = sign[role + 'SignatureDataUrl'] || '';
    if (nestedData) return nestedData;
    // Top-level schema
    const url = insp[role + 'SignatureUrl'] || '';
    if (url) return url;
    const data = insp[role + 'SignatureDataUrl'] || '';
    if (data) return data;
    // Legacy schemas (defensive)
    if (insp.signatures && insp.signatures[role]) return insp.signatures[role];
    if (insp[role + 'Signature']) return insp[role + 'Signature'];
    return '';
  }

  function _signatureBlock(label, name, organization, sigRef, imageMap) {
    const cached = sigRef && imageMap && imageMap.get(sigRef);
    // dataUrl signatures pass through the map unchanged (added by
    // pdfReport._addLocalSignatures). Cloud signatures come back as the
    // fetched base64 dataUrl. Either way, `cached` is what pdfmake renders.
    const sigImg = cached
      ? { image: cached, width: 120, height: 50, fit: [120, 50], alignment: 'left', margin: [0, 4, 0, 4] }
      : { text: '(ยังไม่ลงนาม)', italics: true, color: '#9ca3af', fontSize: 9, margin: [0, 32, 0, 0] };
    return {
      width: '*',
      stack: [
        { text: label, bold: true, color: '#1e3a8a', fontSize: 10 },
        sigImg,
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineColor: '#555' }], margin: [0, 4, 0, 2] },
        { text: _esc(name || '-'), fontSize: 10, color: '#555' },
        organization ? { text: _esc(organization), fontSize: 8, color: '#64748b' } : { text: '', fontSize: 1 }
      ]
    };
  }

  function _signatureSection(insp, imageMap) {
    const sigs = root.InspectionSignatures && typeof root.InspectionSignatures.collect === 'function'
      ? root.InspectionSignatures.collect(insp)
      : null;
    const staffRef = sigs ? sigs.staff.ref : _resolveSignature(insp, 'staff');
    const ownerRef = sigs ? sigs.owner.ref : _resolveSignature(insp, 'owner');
    const stack = [{
      columns: [
        _signatureBlock('ผู้ส่งมอบ (Inspector)', (sigs && sigs.staff.name) || (insp && insp.inspectedBy), (sigs && sigs.staff.organization) || '', staffRef, imageMap),
        _signatureBlock('ผู้รับมอบ (Owner)',     (sigs && sigs.owner.name) || (insp && insp.ownerName),    (sigs && sigs.owner.organization) || '', ownerRef, imageMap)
      ],
      columnGap: 24,
      margin: [0, 20, 0, 0]
    }];

    const witnesses = sigs ? sigs.witnesses.filter(w => w.ref) : [];
    if (witnesses.length) {
      stack.push({ text: 'ผู้ตรวจสอบร่วม (Third Party)', bold: true, color: '#1e3a8a', fontSize: 10, margin: [0, 14, 0, 6] });
      for (let i = 0; i < witnesses.length; i += 2) {
        const left = witnesses[i];
        const right = witnesses[i + 1];
        stack.push({
          columns: [
            _signatureBlock(left.name || ('Witness ' + (i + 1)), left.name, left.organization || '', left.ref, imageMap),
            right ? _signatureBlock(right.name || ('Witness ' + (i + 2)), right.name, right.organization || '', right.ref, imageMap) : { width: '*', text: '' }
          ],
          columnGap: 24,
          margin: [0, 4, 0, 0]
        });
      }
    }

    return { stack };
  }

  function buildDocDefinition(inspection, unit, imageMap, opts = {}) {
    const insp = inspection || {};
    const u = unit || {};
    const items = insp.items || [];
    const todayText = opts.todayText
      || new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
    const fontFamily = opts.fontFamily || DEFAULT_FONT;
    const pass = items.filter(i => (i.result || i.status) === 'pass').length;
    const fail = items.filter(i => (i.result || i.status) === 'fail').length;
    const na = items.filter(i => (i.result || i.status) === 'na').length;
    const pending = items.filter(i => !i.result || (i.result || i.status) === 'pending').length;

    // Group items by category so the table reads naturally with section headers
    const byCat = {};
    items.forEach(it => {
      const c = it.category || it.categoryName || 'อื่น ๆ';
      (byCat[c] = byCat[c] || []).push(it);
    });

    const tableBody = [
      [
        { text: '#', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center', fontSize: 10 },
        { text: 'รายการ', bold: true, fillColor: '#1e3a8a', color: '#fff', fontSize: 10 },
        { text: 'ผล', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center', fontSize: 10 },
        { text: 'ระดับ', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center', fontSize: 10 },
        { text: 'หมายเหตุ', bold: true, fillColor: '#1e3a8a', color: '#fff', fontSize: 10 },
        { text: 'ภาพหลักฐาน', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center', fontSize: 10 }
      ]
    ];
    let no = 1;
    Object.keys(byCat).forEach(catName => {
      tableBody.push(_categoryHeaderRow(catName));
      byCat[catName].forEach(item => {
        tableBody.push(_itemRow(no++, item, imageMap));
      });
    });

    return {
      pageSize: 'A4',
      pageMargins: [28, 38, 28, 42],
      defaultStyle: { font: fontFamily, fontSize: 11, color: '#111', lineHeight: 1.15 },
      content: [
        // Header
        {
          columns: [
            {
              width: '*',
              stack: [
                { text: 'Anvinest Retail', bold: true, fontSize: 16, color: '#1e3a8a' },
                { text: 'รายงานการตรวจรับมอบห้อง — Inspection Report', fontSize: 10, color: '#555', margin: [0, 2, 0, 0] }
              ]
            },
            {
              width: 'auto',
              alignment: 'right',
              stack: [
                { text: 'หมายเลขเอกสาร', fontSize: 9, color: '#999' },
                { text: _esc(insp.id || '-'), bold: true, fontSize: 11, color: '#1e3a8a' },
                { text: 'พิมพ์เมื่อ ' + todayText, fontSize: 9, color: '#999', margin: [0, 4, 0, 0] }
              ]
            }
          ],
          margin: [0, 0, 0, 14]
        },
        // Unit info
        {
          table: {
            widths: ['22%', '28%', '22%', '28%'],
            body: [
              [
                { text: 'หน่วย / Unit', fillColor: '#f0f4ff', bold: true },
                { text: _esc(u.unitNumber || u.unitName || '-') },
                { text: 'โครงการ', fillColor: '#f0f4ff', bold: true },
                { text: _esc(u.projectName || u.projectId || '-') }
              ],
              [
                { text: 'ผู้ตรวจ', fillColor: '#f0f4ff', bold: true },
                { text: _esc(insp.inspectedBy || '-') },
                { text: 'วันที่ตรวจ', fillColor: '#f0f4ff', bold: true },
                { text: _esc(insp.inspectedAt || '-') }
              ],
              [
                { text: 'ขั้นตอน', fillColor: '#f0f4ff', bold: true },
                { text: _stageLabel(insp.handoverStage) },
                { text: 'ผลรวม', fillColor: '#f0f4ff', bold: true },
                {
                  text: _resultLabel(insp.overallResult || 'pending'),
                  color: _resultColor(insp.overallResult || 'pending'),
                  bold: true
                }
              ]
            ]
          },
          fontSize: 10,
          margin: [0, 0, 0, 10]
        },
        // Summary line
        {
          text: 'รวม ' + items.length + ' รายการ  ·  ' +
                'Pass ' + pass + '  ·  Fail ' + fail + '  ·  N/A ' + na + '  ·  Pending ' + pending,
          fontSize: 10, color: '#555', margin: [0, 0, 0, 10]
        },
        // Items table
        {
          table: {
            headerRows: 1,
            widths: [20, '*', 36, 40, 110, 170],
            body: tableBody
          },
          fontSize: 9.5,
          layout: {
            hLineColor: () => '#cbd5e1',
            vLineColor: () => '#cbd5e1',
            paddingLeft: () => 4, paddingRight: () => 4,
            paddingTop: () => 4, paddingBottom: () => 4
          }
        },
        // Notes
        insp.notes ? { text: 'หมายเหตุ: ' + _esc(insp.notes), fontSize: 10, margin: [0, 10, 0, 0] } : null,
        // Signatures
        _signatureSection(insp, imageMap)
      ].filter(Boolean),
      footer: function (currentPage, pageCount) {
        return {
          text: 'หน้า ' + currentPage + ' / ' + pageCount + '   ·   Anvinest Retail Inspection',
          alignment: 'center', fontSize: 8, color: '#999', margin: [0, 14, 0, 0]
        };
      }
    };
  }

  root.PdfDocDef = { buildDocDefinition };
})(typeof window !== 'undefined' ? window : globalThis);
