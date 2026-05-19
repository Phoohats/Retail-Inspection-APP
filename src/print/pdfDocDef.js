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

  // ── 2026-05-19 v4 — Corporate green palette (per user spec) ──
  // pdfmake does NOT support rgba() in fillColor — it falls back to
  // black/orange. All table fills below MUST be opaque hex. Tones
  // are derived from the Anvinest brand (#176A61) but kept readable
  // on white paper for executive PDF + Excel exports.
  const PAL = Object.freeze({
    // Top info "label" cells (Unit / Project / Inspector / Date / ...)
    topInfoFill:   '#EAF4F2',
    topInfoText:   '#0F5B55',
    topInfoBorder: '#B7D8D2',
    // Main items-table header row
    headerFill:    '#DDEDEA',
    headerText:    '#0B4F4A',
    headerBorder:  '#0F5B55',
    // Category section row (▸ structure / ▸ bedroom etc.)
    sectionFill:   '#E6F1EF',
    sectionText:   '#0F5B55',
    sectionBorder: '#B7D8D2',
    // Normal body cells
    bodyFill:      '#FFFFFF',
    bodyAltFill:   '#FAFBFC',
    bodyText:      '#111827',
    innerBorder:   '#C9DDDA',
    // Status pills (background fill + text)
    passFill:      '#E8F5E9', passText:      '#1E7D34',
    failFill:      '#FDECEC', failText:      '#C62828',
    naFill:        '#F1F3F4', naText:        '#5F6368',
    pendingFill:   '#FFF4E0', pendingText:   '#C06A00'
  });

  // ── 2026-05-19 Round 5: branding tokens ───────────────────────
  // Read the current branding (from root.AnvBranding, populated
  // from Firestore /config/branding via the loader). Fall back to
  // Anvinest defaults so the PDF renders even if branding hasn't
  // loaded yet (e.g. first-time use, offline cold-start).
  // (root === globalThis in the module-load IIFE, so this works in
  //  the browser and in any vm-sandbox test fixture.)
  function _brand() {
    const b = (root.AnvBranding && root.AnvBranding.read())
      || {};
    return {
      primary:       b.primary   || '#176A61',
      secondary:     b.secondary || '#0F4E49',
      gold:          b.gold      || '#B88A44',
      tint:          _hexAlpha(b.primary || '#176A61', 0.08),
      soft:          _hexAlpha(b.primary || '#176A61', 0.14),
      companyNameEn: b.companyNameEn || 'ANVINEST',
      subtitle:      b.subtitle || 'Development Partners',
      logoDataUrl:   b.logoDataUrl || '',
      appName:       b.appName || 'Retail Inspection'
    };
  }

  // Hex + alpha → rgba (used for header fill tints in PDF)
  function _hexAlpha(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // Default Anvinest logo as inline SVG markup (used when no custom
  // upload). We feed pdfmake's `svg:` property which renders SVG
  // natively; raster (PNG/JPG) uploads go through `image:` instead.
  const DEFAULT_LOGO_SVG_RAW =
    '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">'
    + '<rect width="64" height="64" rx="8" fill="#0F4E49"/>'
    + '<path d="M4 36 L20 18 L28 24 L36 18 L44 24 L60 36 L60 40 L4 40 Z" fill="#fff"/>'
    + '<rect x="28" y="32" width="8" height="8" fill="#fff"/>'
    + '</svg>';

  // Render a logo node for pdfmake. Uses `svg:` for SVG data URLs
  // (works native), `image:` for raster data URLs.
  function _logoNode(logoDataUrl, width, height, opacityOverride) {
    const w = width || 56, h = height || 56;
    if (!logoDataUrl) {
      const node = { svg: DEFAULT_LOGO_SVG_RAW, width: w, height: h, fit: [w, h] };
      if (opacityOverride != null) node.opacity = opacityOverride;
      return node;
    }
    if (logoDataUrl.indexOf('data:image/svg+xml') === 0) {
      const raw = decodeURIComponent(logoDataUrl.split(',')[1] || '');
      const node = { svg: raw || DEFAULT_LOGO_SVG_RAW, width: w, height: h, fit: [w, h] };
      if (opacityOverride != null) node.opacity = opacityOverride;
      return node;
    }
    const node = { image: logoDataUrl, width: w, height: h, fit: [w, h] };
    if (opacityOverride != null) node.opacity = opacityOverride;
    return node;
  }

  function _esc(s) { return (s == null ? '' : String(s)); }

  function _resultLabel(r) {
    return r === 'pass' ? 'PASS'
      : r === 'fail' ? 'FAIL'
      : r === 'na' ? 'N/A'
      : 'PENDING';
  }

  function _resultColor(r) {
    return r === 'pass' ? PAL.passText
      : r === 'fail' ? PAL.failText
      : r === 'na' ? PAL.naText
      : PAL.pendingText;
  }
  function _resultFill(r) {
    return r === 'pass' ? PAL.passFill
      : r === 'fail' ? PAL.failFill
      : r === 'na' ? PAL.naFill
      : PAL.pendingFill;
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
      { text: String(no), alignment: 'center', color: PAL.bodyText },
      { text: _esc(item.name), color: PAL.bodyText },
      // 2026-05-19 v4: result cell gets a pill-style fill matching status
      { text: _resultLabel(r), color: _resultColor(r), fillColor: _resultFill(r), bold: true, alignment: 'center' },
      { text: _esc(item.severity || (r === 'fail' ? 'minor' : '-')), alignment: 'center', fontSize: 9, color: PAL.naText },
      { text: _esc(item.note), fontSize: 9, color: PAL.bodyText },
      _photoRow(item, imageMap)
    ];
  }

  function _categoryHeaderRow(catName, brand) {
    // 2026-05-19 v4: opaque palette fill (pdfmake doesn't support
    // rgba — using hex from PAL.section* set).
    return [{
      text: '▸ ' + _esc(catName),
      colSpan: 6,
      fillColor: PAL.sectionFill,
      bold: true,
      color: PAL.sectionText,
      margin: [8, 6, 4, 6],
      fontSize: 10,
      characterSpacing: 0.3
    }, '', '', '', '', ''];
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

  function _signatureBlock(label, name, organization, sigRef, imageMap, brand) {
    const cached = sigRef && imageMap && imageMap.get(sigRef);
    // dataUrl signatures pass through the map unchanged (added by
    // pdfReport._addLocalSignatures). Cloud signatures come back as the
    // fetched base64 dataUrl. Either way, `cached` is what pdfmake renders.
    const sigImg = cached
      ? { image: cached, width: 120, height: 50, fit: [120, 50], alignment: 'left', margin: [0, 4, 0, 4] }
      : { text: '(ยังไม่ลงนาม)', italics: true, color: '#9ca3af', fontSize: 9, margin: [0, 32, 0, 0] };
    const labelColor = (brand && brand.secondary) || '#1e3a8a';
    return {
      width: '*',
      stack: [
        { text: label, bold: true, color: labelColor, fontSize: 10 },
        sigImg,
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineColor: '#555' }], margin: [0, 4, 0, 2] },
        { text: _esc(name || '-'), fontSize: 10, color: '#333' },
        organization ? { text: _esc(organization), fontSize: 8, color: '#64748b' } : { text: '', fontSize: 1 }
      ]
    };
  }

  function _signatureSection(insp, imageMap, brand) {
    const sigs = root.InspectionSignatures && typeof root.InspectionSignatures.collect === 'function'
      ? root.InspectionSignatures.collect(insp)
      : null;
    const staffRef = sigs ? sigs.staff.ref : _resolveSignature(insp, 'staff');
    const ownerRef = sigs ? sigs.owner.ref : _resolveSignature(insp, 'owner');
    const labelColor = (brand && brand.secondary) || '#1e3a8a';
    const stack = [{
      columns: [
        _signatureBlock('ผู้ส่งมอบ (Inspector)', (sigs && sigs.staff.name) || (insp && insp.inspectedBy), (sigs && sigs.staff.organization) || '', staffRef, imageMap, brand),
        _signatureBlock('ผู้รับมอบ (Owner)',     (sigs && sigs.owner.name) || (insp && insp.ownerName),    (sigs && sigs.owner.organization) || '', ownerRef, imageMap, brand)
      ],
      columnGap: 24,
      margin: [0, 20, 0, 0]
    }];

    const witnesses = sigs ? sigs.witnesses.filter(w => w.ref) : [];
    if (witnesses.length) {
      stack.push({ text: 'ผู้ตรวจสอบร่วม (Third Party)', bold: true, color: labelColor, fontSize: 10, margin: [0, 14, 0, 6] });
      for (let i = 0; i < witnesses.length; i += 2) {
        const left = witnesses[i];
        const right = witnesses[i + 1];
        stack.push({
          columns: [
            _signatureBlock(left.name || ('Witness ' + (i + 1)), left.name, left.organization || '', left.ref, imageMap, brand),
            right ? _signatureBlock(right.name || ('Witness ' + (i + 2)), right.name, right.organization || '', right.ref, imageMap, brand) : { width: '*', text: '' }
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

    // ── Round 5: pull branding tokens ─────────────────────────
    const brand = _brand();

    // Group items by category so the table reads naturally with section headers
    const byCat = {};
    items.forEach(it => {
      const c = it.category || it.categoryName || 'อื่น ๆ';
      (byCat[c] = byCat[c] || []).push(it);
    });

    // ── 2026-05-19 v4 (user feedback): corporate green palette ──
    // pdfmake renders rgba() as black/orange — all fills are now
    // explicit hex per user-supplied palette.
    const tableBody = [
      [
        { text: '#',           bold: true, fillColor: PAL.headerFill, color: PAL.headerText, alignment: 'center', fontSize: 10 },
        { text: 'รายการ',      bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 10 },
        { text: 'ผล',          bold: true, fillColor: PAL.headerFill, color: PAL.headerText, alignment: 'center', fontSize: 10 },
        { text: 'ระดับ',       bold: true, fillColor: PAL.headerFill, color: PAL.headerText, alignment: 'center', fontSize: 10 },
        { text: 'หมายเหตุ',    bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 10 },
        { text: 'ภาพหลักฐาน', bold: true, fillColor: PAL.headerFill, color: PAL.headerText, alignment: 'center', fontSize: 10 }
      ]
    ];
    let no = 1;
    Object.keys(byCat).forEach(catName => {
      tableBody.push(_categoryHeaderRow(catName, brand));
      byCat[catName].forEach(item => {
        tableBody.push(_itemRow(no++, item, imageMap));
      });
    });

    return {
      pageSize: 'A4',
      // 2026-05-19 v3: watermark removed (user feedback "ดูไม่แพง").
      // Logo identity stays in the header band on every page. Same
      // margins kept so headers/footers line up consistently.
      pageMargins: [32, 72, 32, 56],
      defaultStyle: { font: fontFamily, fontSize: 11, color: '#111', lineHeight: 1.18 },

      content: [
        // ── Brand header: logo + company name + report title + doc# ──
        {
          columns: [
            // Logo tile (60×60)
            {
              width: 64,
              stack: [_logoNode(brand.logoDataUrl, 60, 60)]
            },
            // Brand wordmark + report title
            {
              width: '*',
              margin: [12, 2, 0, 0],
              stack: [
                { text: brand.companyNameEn.toUpperCase(), bold: true, fontSize: 16, color: brand.primary, characterSpacing: 2.5 },
                { text: brand.subtitle, fontSize: 8, color: '#888', characterSpacing: 1.2, margin: [0, 2, 0, 0] },
                { text: 'รายงานการตรวจรับมอบห้อง · Inspection Report', fontSize: 10, color: '#555', margin: [0, 8, 0, 0] }
              ]
            },
            // Doc number block
            {
              width: 'auto',
              alignment: 'right',
              stack: [
                { text: 'หมายเลขเอกสาร', fontSize: 8, color: '#999', characterSpacing: 0.4 },
                { text: _esc(insp.id || '-'), bold: true, fontSize: 11, color: brand.primary, margin: [0, 1, 0, 0] },
                { text: 'พิมพ์เมื่อ', fontSize: 8, color: '#999', margin: [0, 6, 0, 0] },
                { text: todayText, fontSize: 9, color: '#555' }
              ]
            }
          ],
          margin: [0, 0, 0, 10]
        },
        // Brand-coloured divider — visual seal between header and content
        {
          canvas: [
            { type: 'rect', x: 0,   y: 0, w: 380, h: 3, color: brand.primary },
            { type: 'rect', x: 380, y: 0, w: 100, h: 3, color: brand.gold },
            { type: 'rect', x: 480, y: 0, w: 50,  h: 3, color: brand.secondary }
          ],
          margin: [0, 0, 0, 14]
        },
        // ── Unit info (top-info palette) ──
        {
          table: {
            widths: ['22%', '28%', '22%', '28%'],
            body: [
              [
                { text: 'หน่วย / Unit', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _esc(u.unitNumber || u.unitName || '-'), color: PAL.bodyText },
                { text: 'โครงการ', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _esc(u.projectName || u.projectId || '-'), color: PAL.bodyText }
              ],
              [
                { text: 'ผู้ตรวจ', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _esc(insp.inspectedBy || '-'), color: PAL.bodyText },
                { text: 'วันที่ตรวจ', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _esc(insp.inspectedAt || '-'), color: PAL.bodyText }
              ],
              [
                { text: 'ขั้นตอน', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _stageLabel(insp.handoverStage), color: PAL.bodyText },
                { text: 'ผลรวม', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                {
                  text: _resultLabel(insp.overallResult || 'pending'),
                  color: _resultColor(insp.overallResult || 'pending'),
                  fillColor: _resultFill(insp.overallResult || 'pending'),
                  bold: true
                }
              ]
            ]
          },
          fontSize: 10,
          layout: {
            hLineColor: () => PAL.topInfoBorder,
            vLineColor: () => PAL.topInfoBorder,
            hLineWidth:  () => 0.5,
            vLineWidth:  () => 0.5,
            paddingLeft: () => 7, paddingRight: () => 7,
            paddingTop:  () => 6, paddingBottom: () => 6
          },
          margin: [0, 0, 0, 12]
        },
        // ── Summary line ──
        {
          columns: [
            { text: 'รวม ' + items.length + ' รายการ', fontSize: 10, color: brand.secondary, bold: true },
            { text: 'Pass ' + pass, fontSize: 10, color: '#15803d', bold: true, alignment: 'center' },
            { text: 'Fail ' + fail, fontSize: 10, color: '#dc2626', bold: true, alignment: 'center' },
            { text: 'N/A ' + na,    fontSize: 10, color: '#64748b', bold: true, alignment: 'center' },
            { text: 'Pending ' + pending, fontSize: 10, color: '#d97706', bold: true, alignment: 'right' }
          ],
          margin: [0, 0, 0, 12]
        },
        // ── Items table ──
        // headerRows: 1 + keepWithHeaderRows + dontBreakRows make
        // pdfmake repeat the header row on every page and keep
        // single rows from splitting across page breaks.
        {
          table: {
            headerRows: 1,
            widths: [20, '*', 36, 40, 110, 170],
            body: tableBody,
            dontBreakRows: true,
            keepWithHeaderRows: 1
          },
          fontSize: 9.5,
          layout: {
            // Thick crisp brand line right under the header; soft
            // green-grey for everything else inside the table.
            hLineColor: function (rowIndex) {
              return rowIndex === 1 ? PAL.headerBorder : PAL.innerBorder;
            },
            hLineWidth: function (rowIndex) {
              return rowIndex === 1 ? 1.5 : 0.5;
            },
            vLineColor: () => PAL.innerBorder,
            vLineWidth: () => 0.5,
            paddingLeft:   () => 5,
            paddingRight:  () => 5,
            paddingTop:    () => 5,
            paddingBottom: () => 5,
            // Subtle row striping — every other body row gets a
            // very faint warm-grey tint.
            fillColor: function (rowIndex, node) {
              if (rowIndex === 0) return null;  // header has its own fill
              // Category rows also bring their own fill (sectionFill)
              // Don't double-fill them — only stripe true body rows.
              return rowIndex % 2 === 0 ? PAL.bodyAltFill : PAL.bodyFill;
            }
          }
        },
        // ── Notes ──
        insp.notes ? { text: 'หมายเหตุ: ' + _esc(insp.notes), fontSize: 10, margin: [0, 10, 0, 0], color: '#333' } : null,
        // ── Signatures ──
        _signatureSection(insp, imageMap, brand)
      ].filter(Boolean),

      // ── Footer ── (brand-aware)
      footer: function (currentPage, pageCount) {
        return {
          margin: [32, 14, 32, 0],
          columns: [
            {
              width: '*',
              text: brand.companyNameEn + '  ·  ' + brand.subtitle,
              fontSize: 8, color: '#999', characterSpacing: 0.6
            },
            {
              width: 'auto',
              text: 'หน้า ' + currentPage + ' / ' + pageCount,
              fontSize: 8, color: '#999', alignment: 'right'
            }
          ]
        };
      }
    };
  }

  root.PdfDocDef = { buildDocDefinition };
})(typeof window !== 'undefined' ? window : globalThis);
