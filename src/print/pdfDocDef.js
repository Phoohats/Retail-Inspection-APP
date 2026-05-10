'use strict';
// ============================================================
//  pdfDocDef.js
//  Pure builder of a pdfmake document-definition object from
//  an inspection + unit + an image-map (cloud URL → dataUrl).
//
//  Public API:
//    buildDocDefinition(inspection, unit, imageMap, opts) -> docDef
//      • imageMap: Map<url, dataUrl|null>
//      • opts.todayText: optional pre-formatted Thai date
//
//  Design:
//    • No DOM access — keeps unit-testable.
//    • All photo slots fall through to a "upload pending" stub
//      when their cloud URL is missing or imageMap entry is null
//      (Phase 1 — Phase 2 will swap in IndexedDB blobs).
//    • Layout mirrors the existing #printDoc HTML one-to-one
//      so the printed report visually matches what users know.
// ============================================================

(function (root) {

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
    return s === 'before' ? 'ก่อนรับมอบ' : s === 'after' ? 'หลังรับมอบ' : s === 'movein' ? 'เข้าอยู่' : (s || '-');
  }

  function _photoCell(photo, imageMap) {
    const cloudUrl = photo && (photo.downloadUrl || photo.url);
    const cached = cloudUrl && imageMap && imageMap.get(cloudUrl);
    if (cached) {
      return { image: cached, width: 64, height: 64, margin: [0, 0, 4, 4] };
    }
    // Pending / failed — render a 64×64 yellow placeholder text cell.
    return {
      table: {
        widths: [60],
        body: [[{ text: 'upload\npending', alignment: 'center', fontSize: 7, color: '#b45309' }]]
      },
      layout: {
        hLineColor: () => '#facc15', vLineColor: () => '#facc15',
        fillColor: () => '#fffbeb',
        paddingTop: () => 18, paddingBottom: () => 18
      },
      width: 64,
      margin: [0, 0, 4, 4]
    };
  }

  function _photoRow(item, imageMap) {
    const photos = (item.photos || []);
    if (!photos.length) return { text: 'ไม่มีภาพ', italics: true, color: '#999', fontSize: 8 };
    const cells = photos.map(p => _photoCell(p, imageMap));
    return { columns: cells, columnGap: 4 };
  }

  function _itemRow(no, item, imageMap) {
    const r = item.result || item.status || 'pending';
    return [
      { text: String(no), alignment: 'center' },
      { text: _esc(item.name) },
      { text: _resultLabel(r), color: _resultColor(r), bold: true, alignment: 'center' },
      { text: _esc(item.severity || (r === 'fail' ? 'minor' : '-')), alignment: 'center', fontSize: 8 },
      { text: _esc(item.note), fontSize: 8 },
      _photoRow(item, imageMap)
    ];
  }

  function _categoryRow(catName, span = 6) {
    return [{ text: _esc(catName), colSpan: span, fillColor: '#dbeafe', bold: true, color: '#1e40af', margin: [4, 4, 4, 4] }, '', '', '', '', ''];
  }

  function _signatureSection(insp, imageMap) {
    const owner = (insp.signatures && insp.signatures.owner) || insp.ownerSignature || '';
    const staff = (insp.signatures && insp.signatures.staff) || insp.staffSignature || '';
    const sigImg = (sigUrl) => sigUrl && imageMap && imageMap.get(sigUrl)
      ? { image: imageMap.get(sigUrl), width: 110, height: 50, fit: [110, 50] }
      : { text: ' ', margin: [0, 30, 0, 0] };
    return {
      columns: [
        {
          width: '*',
          stack: [
            { text: 'ผู้ส่งมอบ (Inspector)', bold: true, color: '#1e3a8a', fontSize: 9 },
            sigImg(staff),
            { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineColor: '#555' }], margin: [0, 8, 0, 2] },
            { text: _esc(insp.inspectedBy || '-'), fontSize: 9, color: '#555' }
          ]
        },
        {
          width: '*',
          stack: [
            { text: 'ผู้รับมอบ (Owner)', bold: true, color: '#1e3a8a', fontSize: 9 },
            sigImg(owner),
            { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineColor: '#555' }], margin: [0, 8, 0, 2] },
            { text: _esc(insp.ownerName || '-'), fontSize: 9, color: '#555' }
          ]
        }
      ],
      columnGap: 20,
      margin: [0, 16, 0, 0]
    };
  }

  function buildDocDefinition(inspection, unit, imageMap, opts = {}) {
    const insp = inspection || {};
    const u = unit || {};
    const items = insp.items || [];
    const todayText = opts.todayText
      || new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
    const pass = items.filter(i => (i.result || i.status) === 'pass').length;
    const fail = items.filter(i => (i.result || i.status) === 'fail').length;
    const na = items.filter(i => (i.result || i.status) === 'na').length;
    const pending = items.filter(i => !i.result || (i.result || i.status) === 'pending').length;

    // Group items by category
    const byCat = {};
    items.forEach(it => {
      const c = it.category || it.categoryName || 'อื่น ๆ';
      (byCat[c] = byCat[c] || []).push(it);
    });

    const tableBody = [
      [
        { text: '#', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center' },
        { text: 'รายการ', bold: true, fillColor: '#1e3a8a', color: '#fff' },
        { text: 'ผล', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center' },
        { text: 'ระดับ', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center' },
        { text: 'หมายเหตุ', bold: true, fillColor: '#1e3a8a', color: '#fff' },
        { text: 'ภาพ', bold: true, fillColor: '#1e3a8a', color: '#fff', alignment: 'center' }
      ]
    ];
    let no = 1;
    Object.keys(byCat).forEach(catName => {
      tableBody.push(_categoryRow(catName));
      byCat[catName].forEach(item => {
        tableBody.push(_itemRow(no++, item, imageMap));
      });
    });

    return {
      pageSize: 'A4',
      pageMargins: [28, 32, 28, 36],
      defaultStyle: { font: 'Roboto', fontSize: 9, color: '#111' },
      content: [
        // Header
        {
          columns: [
            {
              width: '*',
              stack: [
                { text: 'Anvinest Retail', bold: true, fontSize: 13, color: '#1e3a8a' },
                { text: 'รายงานการตรวจรับมอบห้อง', fontSize: 9, color: '#555' }
              ]
            },
            {
              width: 'auto',
              alignment: 'right',
              stack: [
                { text: 'Inspection Report', fontSize: 9, color: '#555' },
                { text: 'หมายเลขเอกสาร', fontSize: 8, color: '#999' },
                { text: _esc(insp.id || '-'), bold: true, fontSize: 10, color: '#1e3a8a' },
                { text: 'พิมพ์เมื่อ ' + todayText, fontSize: 8, color: '#999' }
              ]
            }
          ],
          margin: [0, 0, 0, 12]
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
                  color: _resultColor(insp.overallResult || 'pending'), bold: true
                }
              ]
            ]
          },
          fontSize: 9,
          margin: [0, 0, 0, 8]
        },
        // Summary line
        {
          text: 'รวม ' + items.length + ' รายการ · ' +
                'Pass ' + pass + ' · Fail ' + fail + ' · N/A ' + na + ' · Pending ' + pending,
          fontSize: 9, color: '#555', margin: [0, 0, 0, 8]
        },
        // Items table
        {
          table: {
            headerRows: 1,
            widths: [18, '*', 32, 36, 80, 140],
            body: tableBody
          },
          fontSize: 8,
          layout: {
            hLineColor: () => '#cbd5e1',
            vLineColor: () => '#cbd5e1',
            paddingLeft: () => 3, paddingRight: () => 3,
            paddingTop: () => 3, paddingBottom: () => 3
          }
        },
        // Notes
        insp.notes ? { text: 'หมายเหตุ: ' + _esc(insp.notes), fontSize: 9, margin: [0, 8, 0, 0] } : null,
        // Signatures
        _signatureSection(insp, imageMap)
      ].filter(Boolean),
      footer: function (currentPage, pageCount) {
        return {
          text: 'หน้า ' + currentPage + ' / ' + pageCount + '   ·   Anvinest Retail Inspection',
          alignment: 'center', fontSize: 7, color: '#999', margin: [0, 12, 0, 0]
        };
      }
    };
  }

  root.PdfDocDef = { buildDocDefinition };
})(typeof window !== 'undefined' ? window : globalThis);
