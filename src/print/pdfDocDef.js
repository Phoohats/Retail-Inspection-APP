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
//    • Sizes tuned for A4 — 11pt body, 9.5pt table, 16pt header.
//      Evidence-photo cells are fit-boxed from the column width (2 per row,
//      aspect preserved) so the pair always fits the ภาพหลักฐาน column —
//      see PHOTO_W.
// ============================================================

(function (root) {

  const DEFAULT_FONT = 'Sarabun';

  // ── Evidence photos — 2026-11-15 layout ─────────────────────────────
  // Photos used to sit inside a 120 pt table column: 52×39 pt each (portrait
  // phone shots ~29×39 pt, about 1 cm wide), with gaps around them, and the
  // column cost ~120 pt on every one of ~89 rows ("ไม่มีภาพ"). Now the items
  // table keeps a narrow "รูป" reference column (D1, D2 …) and the photos go
  // to their own section after the table: same-size tiles, TILE_COLS per row,
  // TILE_GAP apart, each photo fit (aspect kept) and centred in its tile.
  const PAGE_W    = 595.28;         // A4 width (pt)
  const PAGE_MX   = 32;             // left/right page margin (pageMargins below)
  const CONTENT_W = PAGE_W - 2 * PAGE_MX;                                         // ≈531
  const TILE_COLS = 3;
  const TILE_GAP  = 8;
  const TILE_W = Math.floor((CONTENT_W - TILE_GAP * (TILE_COLS - 1)) / TILE_COLS); // 171
  const TILE_H = Math.round(TILE_W * 3 / 4);                                       // 128 (4:3)
  const TILE_MAX_H = Math.round(TILE_W * 4 / 3);                                   // 228 (3:4 portrait)
  const REF_COL_W = 40;             // "รูป" reference column in the items table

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
  // from tenant-scoped Firestore branding via the loader). Fall back to
  // PiChang defaults so the PDF renders even if branding hasn't
  // loaded yet (e.g. first-time use, offline cold-start).
  // (root === globalThis in the module-load IIFE, so this works in
  //  the browser and in any vm-sandbox test fixture.)
  function _brand(override) {
    const b = override || ((root.AnvBranding && root.AnvBranding.read()) || {});
    const defaultLogo = (root.AnvBranding && root.AnvBranding.DEFAULT_LOGO_SVG) || '';
    return {
      primary:       b.primary   || '#2C7D7B',
      secondary:     b.secondary || '#0D1D3D',
      gold:          b.gold      || '#D4AF37',
      tint:          _hexAlpha(b.primary || '#2C7D7B', 0.08),
      soft:          _hexAlpha(b.primary || '#2C7D7B', 0.14),
      companyNameEn: b.companyNameEn || 'PiChang Inspect',
      subtitle:      b.subtitle || 'by BuildFlow',
      logoDataUrl:   b.logoDataUrl || defaultLogo,
      appName:       b.appName || 'Retail Inspection',
      reportTitle:   b.reportTitle || 'Inspection Report',
      footerText:    b.footerText || '{companyNameEn} · {subtitle}'
    };
  }

  function _templateText(template, brand, extras) {
    const ctx = Object.assign({
      companyNameEn: brand.companyNameEn || '',
      subtitle: brand.subtitle || '',
      appName: brand.appName || '',
      reportTitle: brand.reportTitle || '',
      documentId: '',
      page: '',
      pages: ''
    }, extras || {});
    if (root.AnvBranding && typeof root.AnvBranding.renderTemplate === 'function') {
      return root.AnvBranding.renderTemplate(template, ctx);
    }
    return String(template || '').replace(/\{([a-zA-Z0-9_.-]+)\}/g, function (_, key) {
      return ctx[key] == null ? '' : String(ctx[key]);
    });
  }

  // Hex + alpha → rgba (used for header fill tints in PDF)
  function _hexAlpha(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // Default PiChang Inspect platform logo (fallback only — normal path uses the PNG).
  // Fed to pdfmake's `svg:` property which renders SVG natively;
  // raster (PNG/JPG) uploads go through `image:` instead.
  // Updated 2026-05-20 — replaced earlier arch-mark approximation with
  // the canonical company wordmark provided by branding owner. Source:
  // assets/img/anvinest-logo.svg in this repo.
  const DEFAULT_LOGO_SVG_RAW =
    '<svg viewBox="0 0 520 160" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="title desc"> <title id="title">PiChang Inspect by BuildFlow</title> <desc id="desc">Default platform logo for PiChang Inspect.</desc> <defs> <linearGradient id="teal" x1="0" y1="0" x2="1" y2="1"> <stop offset="0" stop-color="#2C7D7B"/> <stop offset="1" stop-color="#56A7A0"/> </linearGradient> <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"> <stop offset="0" stop-color="#D4AF37"/> <stop offset="1" stop-color="#F1CF63"/> </linearGradient> </defs> <rect width="520" height="160" fill="none"/> <g transform="translate(24 22)" fill="none" stroke-linecap="round" stroke-linejoin="round"> <path d="M36 86 L36 54 L75 31 L75 6 L104 25 L104 104 L75 104 L75 53" stroke="#0D1D3D" stroke-width="10"/> <path d="M104 30 L136 49 L136 105 L104 105" stroke="url(#teal)" stroke-width="10"/> <path d="M18 102 L54 79 L92 110" stroke="#0D1D3D" stroke-width="10"/> <path d="M98 94 L126 121 L178 61" stroke="url(#gold)" stroke-width="13"/> <path d="M57 109 H68 M57 122 H68 M80 109 H91 M80 122 H91" stroke="#0D1D3D" stroke-width="5"/> </g> <g font-family="Inter, Arial, sans-serif"> <text x="225" y="70" font-size="54" font-weight="800" fill="#0D1D3D" letter-spacing="-1">PiChang</text> <text x="225" y="116" font-size="42" font-weight="400" fill="#2C7D7B" letter-spacing="12">Inspect</text> <line x1="227" y1="137" x2="300" y2="137" stroke="#D4AF37" stroke-width="2"/> <text x="314" y="143" font-size="20" font-weight="500" fill="#0D1D3D">by BuildFlow</text> <line x1="448" y1="137" x2="492" y2="137" stroke="#D4AF37" stroke-width="2"/> </g> </svg>';

  // Render a logo node for pdfmake. Uses `svg:` for SVG data URLs
  // (works native), `image:` for raster data URLs.
  // 2026-06-07 — use `fit: [w, h]` ONLY (no width+height). pdfmake distorts when
  // BOTH width AND height are set; `fit` scales the logo to CONTAIN within the
  // w×h box preserving aspect ratio, so square AND rectangular customer logos
  // render without stretching.
  function _logoNode(logoDataUrl, width, height, opacityOverride) {
    const w = width || 56, h = height || 56;
    if (!logoDataUrl) {
      const node = { svg: DEFAULT_LOGO_SVG_RAW, fit: [w, h] };
      if (opacityOverride != null) node.opacity = opacityOverride;
      return node;
    }
    if (logoDataUrl.indexOf('data:image/svg+xml') === 0) {
      const raw = decodeURIComponent(logoDataUrl.split(',')[1] || '');
      const node = { svg: raw || DEFAULT_LOGO_SVG_RAW, fit: [w, h] };
      if (opacityOverride != null) node.opacity = opacityOverride;
      return node;
    }
    const node = { image: logoDataUrl, fit: [w, h] };
    if (opacityOverride != null) node.opacity = opacityOverride;
    return node;
  }

  function _esc(s) { return (s == null ? '' : String(s)); }

  // 2026-11-15 — Thai labels (the report goes to Thai owners / tenants).
  function _resultLabel(r) {
    return r === 'pass' ? 'ผ่าน'
      : r === 'fail' ? 'ไม่ผ่าน'
      : r === 'na' ? 'ไม่มีจุดนี้'
      : 'รอตรวจ';
  }
  function _sevLabel(v) {
    return v === 'minor' ? 'เล็กน้อย'
      : v === 'major' ? 'ปานกลาง'
      : v === 'critical' ? 'ร้ายแรง'
      : (v ? String(v) : '-');
  }
  function _sevColor(v) {
    return v === 'critical' ? '#B42318' : v === 'major' ? '#B45309' : PAL.naText;
  }
  // Defect tag colours by severity: critical = solid red, major = amber,
  // minor = soft grey, unknown = the fail pink.
  function _sevPill(v) {
    return v === 'critical' ? { fill: '#B42318', text: '#FFFFFF' }
      : v === 'major' ? { fill: '#FDE7C2', text: '#8A4B00' }
      : v === 'minor' ? { fill: '#EEF1F3', text: '#46535F' }
      : { fill: PAL.failFill, text: PAL.failText };
  }
  const SEV_RANK = { critical: 0, major: 1, minor: 2 };
  function _sevRank(item) {
    const r = item && (item.result || item.status);
    if (r !== 'fail') return 4;
    return (item.severity in SEV_RANK) ? SEV_RANK[item.severity] : 3;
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

  // 2026-05-21 — a round is "superseded" when the unit has moved to a later
  // round (unit.currentRound > insp.round): the inspector started over, so this
  // round renders as FAIL in BOTH the result banner and the ผลรวม cell. Single
  // source of truth — the two render sites must never compute this differently.
  function _isSupersededRound(insp, u) {
    return (Number(u && u.currentRound) || 0) > (Number(insp && insp.round) || 1);
  }

  function _stageLabel(s) {
    return s === 'before' ? 'ก่อนรับมอบ'
      : s === 'after' ? 'หลังรับมอบ'
      : s === 'movein' ? 'เข้าอยู่'
      : (s || '-');
  }

  // 2026-05-22 — Format an inspection-date value as DD/MM/YY for the
  // report header. Accepts:
  //   • ISO date strings "YYYY-MM-DD..." (extracts without Date so the
  //     UTC-midnight + Asia/Bangkok offset bug can't shift the day)
  //   • Anything Date.parse() understands
  //   • Pre-formatted display strings (returned untouched)
  function _formatDateShort(value) {
    // 2026-11-15 — one date style in the report: "15 พ.ย. 2569" (Buddhist
    // era), same family as the long date in the header.
    const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    if (!value) return '-';
    const s = String(value);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return Number(m[3]) + ' ' + TH_MON[Number(m[2]) - 1] + ' ' + (Number(m[1]) + 543);
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      return d.getDate() + ' ' + TH_MON[d.getMonth()] + ' ' + (d.getFullYear() + 543);
    }
    return s; // unknown shape — surface as-is
  }

  // 2026-05-22 — Meter readings come primarily from the dedicated
  // inspection-level fields (insp.electricStart / insp.waterStart)
  // captured by the metaElec + metaWater inputs on inspect.html. We
  // still fall back to items[e07|p07].note so reports for older
  // inspections that recorded the meter only in the checklist item
  // note still render the number.
  function _meterReading(insp, items, fieldName, itemId) {
    const v = insp && insp[fieldName];
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return String(v).trim();
    }
    if (!Array.isArray(items) || !itemId) return '-';
    const item = items.find((it) => it && it.id === itemId);
    if (!item) return '-';
    const note = (item.note == null ? '' : String(item.note)).trim();
    return note || '-';
  }

  // 2026-05-22 — Owner / sign-off name resolution. Mirrors the logic
  // in _signatureSection so the header table + the signature block
  // show the same person.
  function _resolveOwnerName(insp) {
    if (!insp) return '-';
    const sign = insp.sign || {};
    const fromCollect =
      root.InspectionSignatures && typeof root.InspectionSignatures.collect === 'function'
        ? (root.InspectionSignatures.collect(insp).owner || {}).name
        : '';
    return _esc(fromCollect || sign.ownerName || insp.ownerName || '-');
  }
  function _resolveStaffName(insp) {
    if (!insp) return '-';
    const sign = insp.sign || {};
    const fromCollect =
      root.InspectionSignatures && typeof root.InspectionSignatures.collect === 'function'
        ? (root.InspectionSignatures.collect(insp).staff || {}).name
        : '';
    return _esc(fromCollect || sign.staffName || insp.inspectedBy || '-');
  }

  // One photo tile (TILE_W × TILE_H, light grey) + caption. Three states:
  //   1. cached  → embed image, fit (aspect kept) and centred in the tile
  //   2. cloud URL exists but imageMap.get() returned null → cloud-fetch
  //      failed (CORS / network / token revoked): orange "ดาวน์โหลดรูปไม่ได้"
  //   3. no cloud URL at all (pendingUpload / uploadFailed) → genuine
  //      "รูปยังอัปโหลดไม่เสร็จ" — yellow.
  function _photoTile(photo, imageMap, caption) {
    const cloudUrl = photo && (photo.downloadUrl || photo.url);
    const isCloudUrl = typeof cloudUrl === 'string' && /^https?:\/\//i.test(cloudUrl);
    const cached = isCloudUrl && imageMap && imageMap.get(cloudUrl);
    let inner, fill = '#F1F4F3';
    if (cached) {
      // 2026-11-15 owner: most phone photos are portrait, and a landscape
      // frame turned them into thin strips between grey bars ("ห่างกันและแปลก").
      // Each photo now takes the full column width at its own shape:
      // landscape 4:3 → 171×128, portrait 3:4 → 171×228 (capped at TILE_MAX_H).
      // fit:[w,h] keeps the aspect ratio. No grey frame around real photos.
      return {
        width: TILE_W,
        stack: [
          { image: cached, fit: [TILE_W, TILE_MAX_H] },
          { text: caption || '', fontSize: 8, color: PAL.naText, alignment: 'center', margin: [0, 2, 0, 0] }
        ]
      };
    } else {
      const fetchFailed = isCloudUrl && imageMap && imageMap.has(cloudUrl) && imageMap.get(cloudUrl) == null;
      fill = fetchFailed ? '#FFF7ED' : '#FFFBEB';
      inner = {
        text: fetchFailed ? 'ดาวน์โหลดรูปไม่ได้' : 'รูปยังอัปโหลดไม่เสร็จ',
        alignment: 'center', fontSize: 9, color: fetchFailed ? '#9A3412' : '#B45309',
        margin: [4, TILE_H / 2 - 8, 4, 0]
      };
    }
    return {
      width: TILE_W,
      stack: [
        {
          table: { widths: [TILE_W], heights: [TILE_H], body: [[inner]] },
          layout: {
            hLineWidth: () => 0, vLineWidth: () => 0,
            paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0,
            fillColor: () => fill
          }
        },
        { text: caption || '', fontSize: 8, color: PAL.naText, alignment: 'center', margin: [0, 2, 0, 0] }
      ]
    };
  }

  // Photos → rows of TILE_COLS same-size tiles. Each row is unbreakable so a
  // tile never splits across pages. Short last rows are padded with empty
  // columns so every tile keeps the same width and left alignment.
  function _photoTileRows(photos, imageMap, captionPrefix) {
    const list = Array.isArray(photos) ? photos : [];
    const rows = [];
    for (let i = 0; i < list.length; i += TILE_COLS) {
      const cols = [];
      for (let k = 0; k < TILE_COLS; k++) {
        const ph = list[i + k];
        cols.push(ph ? _photoTile(ph, imageMap, (captionPrefix || 'รูป ') + (i + k + 1)) : { width: TILE_W, text: '' });
      }
      rows.push({ columns: cols, columnGap: TILE_GAP, margin: [0, 0, 0, TILE_GAP], unbreakable: true });
    }
    return rows;
  }

  // Narrow "รูป" cell in the items table: the evidence reference (D1 …) and
  // how many photos it has, or "-" when the row has nothing to show.
  function _refCell(ref, nPhotos) {
    if (!ref) return { text: '-', alignment: 'center', color: '#bbb', fontSize: 9 };
    const t = [{ text: ref, bold: true, color: PAL.headerText, fontSize: 9 }];
    if (nPhotos) t.push({ text: '\n' + nPhotos + ' รูป', fontSize: 8, color: PAL.naText });
    return { text: t, alignment: 'center' };
  }

  // Phase 3d (fix_column) + 2A — dedicated ตำแหน่ง cell: the unit plan with this
  // point's pin baked in (PdfImages.compositePlanPin), keyed by itemId|instId
  // (instId='' = the item-level point), or '-' when no pin was placed.
  function _planCell(itemId, instId, planPinMap) {
    const key = String(itemId || '') + '|' + String(instId || '');
    const entry = planPinMap && planPinMap[key];
    if (!entry || !entry.img) return { text: '-', alignment: 'center', color: '#bbb', fontSize: 9 };
    const stack = [{ image: entry.img, width: 92, alignment: 'center', margin: [0, 2, 0, 1] }];
    if (entry.label) stack.push({ text: entry.label, alignment: 'center', fontSize: 8, color: '#777' });
    return { stack: stack };
  }

  // The item-level row (point 1). planEnabled appends the ตำแหน่ง cell.
  function _itemRow(no, item, imageMap, planPinMap, planEnabled, ref) {
    const r = item.result || item.status || 'pending';
    const row = [
      { text: String(no), alignment: 'center', color: PAL.bodyText },
      { text: _esc(item.name), color: PAL.bodyText },
      // 2026-05-19 v4: result cell gets a pill-style fill matching status
      { text: _resultLabel(r), color: _resultColor(r), fillColor: _resultFill(r), bold: true, alignment: 'center', fontSize: 9 },
      { text: r === 'fail' ? _sevLabel(item.severity) : '-', alignment: 'center', fontSize: 9, color: r === 'fail' ? _sevColor(item.severity) : '#bbb' },
      { text: _esc(item.note), fontSize: 9, color: PAL.bodyText }
    ];
    if (planEnabled) row.push(_planCell(item.id, '', planPinMap));
    row.push(_refCell(ref, (item.photos || []).length));
    return row;
  }

  // 2A — a sub-defect point (instance) row: indented "จุดที่ N" with its own
  // ผล/ระดับ/หมายเหตุ/ตำแหน่ง(its pin)/ภาพ(its photos). Matches Excel + screen.
  function _instanceRow(item, inst, idx, imageMap, planPinMap, planEnabled, ref) {
    const r = inst.result || 'fail';
    const row = [
      { text: '', alignment: 'center' },
      // No special glyph (Sarabun has no ↳); a left indent signals the sub-row.
      { text: 'จุดที่ ' + (idx + 2), margin: [12, 0, 0, 0], italics: true, color: PAL.naText },
      { text: _resultLabel(r), color: _resultColor(r), fillColor: _resultFill(r), bold: true, alignment: 'center', fontSize: 9 },
      { text: _sevLabel(inst.severity), alignment: 'center', fontSize: 9, color: _sevColor(inst.severity) },
      { text: _esc(inst.note), fontSize: 9, color: PAL.bodyText }
    ];
    if (planEnabled) row.push(_planCell(item.id, inst.id, planPinMap));
    row.push(_refCell(ref, (inst.photos || []).length));
    return row;
  }

  function _categoryHeaderRow(catName, brand, cols) {
    const c = cols || 7;
    // 2026-05-19 v4: opaque palette fill (pdfmake doesn't support
    // rgba — using hex from PAL.section* set).
    // 2026-05-29 — Dropped leading '▸' (U+25B8 BLACK RIGHT-POINTING SMALL
    // TRIANGLE). Sarabun TTF (registered as the PDF font) has no glyph
    // for U+25B8 → pdfmake rendered it as □ tofu. The opaque fill colour
    // + bold + upper-case characterSpacing already provide the section-
    // header visual cue; the bullet was decorative. Verified via cmap
    // probe — see commit message + versions/preFix_pdfTofuIcons_20260529.
    const fillers = [];
    for (let i = 1; i < c; i++) fillers.push('');
    return [{
      text: _esc(catName),
      colSpan: c,
      fillColor: PAL.sectionFill,
      bold: true,
      color: PAL.sectionText,
      margin: [10, 6, 4, 6],
      fontSize: 10
    }].concat(fillers);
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


  function _qrBlock(url, brand, status) {
    if (url) {
      return {
        alignment: 'center',
        margin: [0, 12, 0, 8],
        stack: [
          { text: 'สแกน QR เพื่อดูรายงานฉบับนี้ออนไลน์', alignment: 'center', fontSize: 9, bold: true, color: brand.primary },
          { qr: String(url), fit: 88, alignment: 'center', margin: [0, 6, 0, 0] }
          // 2026-05-29 — Removed the raw URL text node below the QR. It was
          // a long, ugly firebasestorage.googleapis.com link that broke the
          // clean look of the sign-off section. The QR itself carries the URL.
        ]
      };
    }
    // 2026-06-16 — Draft has no public QR (the customer-facing report is only
    // uploaded on Submit/Sign, so a draft QR would 404). Previously we returned
    // null → the QR slot was SILENTLY empty, which read as "the QR disappeared /
    // app is broken". Render a clear placeholder so the absence is intentional.
    if (status !== 'submitted' && status !== 'signed') {
      return {
        alignment: 'center',
        margin: [0, 12, 0, 8],
        stack: [
          { text: '🔒 QR สำหรับลูกค้า/ผู้รับเหมาจะปรากฏหลังกด Submit / Sign-off', alignment: 'center', fontSize: 9, italics: true, color: '#94a3b8' },
          { text: '(รายงานฉบับร่างยังแชร์สาธารณะไม่ได้)', alignment: 'center', fontSize: 8, color: '#cbd5e1', margin: [0, 2, 0, 0] }
        ]
      };
    }
    return null;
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

  // 2026-11-15 — "รายการที่ไม่ผ่าน และรูปประกอบ": one block per evidence row
  // (fail items, and any item with photos), in table order, keyed by the same
  // D-reference shown in the table. Header + note + first photo row stay
  // together on a page; later photo rows may move to the next page.
  function _visibleInstances(item) {
    return (item.instances || []).filter(x => x && !x.deletedAt);
  }
  function _evidenceBlock(ev, imageMap) {
    const item = ev.item;
    const r = item.result || item.status || 'pending';
    const tag = r === 'fail'
      ? _resultLabel(r) + ' · ' + _sevLabel(item.severity)
      : _resultLabel(r);
    const pill = r === 'fail' ? _sevPill(item.severity) : { fill: _resultFill(r), text: _resultColor(r) };
    const head = {
      table: {
        widths: ['auto', '*', 'auto'],
        body: [[
          { text: ev.ref, bold: true, color: '#FFFFFF', fillColor: PAL.headerText, alignment: 'center', margin: [4, 2, 4, 2] },
          { text: [{ text: 'ข้อ ' + ev.no + '  ', color: PAL.naText, fontSize: 9 }, { text: _esc(item.name), bold: true }], margin: [4, 2, 4, 2] },
          { text: tag, bold: true, fontSize: 9, color: pill.text, fillColor: pill.fill, margin: [6, 3, 6, 2], noWrap: true }
        ]]
      },
      layout: 'noBorders',
      margin: [0, 0, 0, 4]
    };
    const meta = [];
    meta.push({ text: [{ text: 'หมวด ', color: PAL.naText }, _esc(ev.catName)], fontSize: 9, margin: [0, 0, 0, 2] });
    if (item.note) meta.push({ text: _esc(item.note), fontSize: 10, margin: [0, 0, 0, 4] });
    const rows = _photoTileRows(item.photos, imageMap, 'รูป ');
    if (!rows.length) meta.push({ text: 'ไม่มีรูป', italics: true, color: '#999', fontSize: 9, margin: [0, 0, 0, 4] });
    // Keep the whole defect (heading + every photo row + extra points) on one
    // page when it can fit (≤ 2 photo rows in total). Bigger defects break
    // between rows, and each continued row is labelled "D4 (ต่อ)" so a
    // contractor handed one page still knows what the photos belong to.
    const insts = _visibleInstances(item);
    const totalRows = rows.length + insts.reduce((n, x) => n + Math.ceil(((x.photos || []).length) / TILE_COLS), 0);
    const keepAll = totalRows <= 2;
    const cont = (row) => keepAll ? row : { stack: [{ text: ev.ref + ' (ต่อ) · ' + _esc(item.name), fontSize: 8, color: PAL.naText, margin: [0, 0, 0, 2] }, row], unbreakable: true };
    const out = [{ stack: [head].concat(meta, rows.slice(0, 1)), unbreakable: true }].concat(rows.slice(1).map(cont));
    _visibleInstances(item).forEach((inst, idx) => {
      const ir = inst.result || 'fail';
      const sub = {
        text: [
          { text: 'จุดที่ ' + (idx + 2) + '  ', bold: true, color: PAL.sectionText },
          { text: _resultLabel(ir) + (inst.severity ? ' · ' + _sevLabel(inst.severity) : ''), color: _resultColor(ir), bold: true, fontSize: 9 },
          inst.note ? { text: '  ' + _esc(inst.note), fontSize: 10 } : ''
        ],
        margin: [0, 2, 0, 4]
      };
      const irows = _photoTileRows(inst.photos, imageMap, 'รูป ');
      out.push({ stack: [sub].concat(irows.slice(0, 1)), unbreakable: true });
      irows.slice(1).forEach(x => out.push(cont(x)));
    });
    return keepAll
      ? { stack: out, margin: [0, 0, 0, 14], unbreakable: true }
      : { stack: out, margin: [0, 0, 0, 14] };
  }
  // One-glance list of every defect, worst first (persona panel: "page 1 is
  // half empty; how many are ร้ายแรง?"). Same D-codes as the blocks below.
  function _evidenceSummary(evList) {
    const body = [[
      { text: 'รหัส', bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 9, alignment: 'center' },
      { text: 'รายการ', bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 9 },
      { text: 'หมวด', bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 9 },
      { text: 'ความรุนแรง', bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 9, alignment: 'center' },
      { text: 'รูป', bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 9, alignment: 'center' }
    ]];
    evList.forEach(ev => {
      const it = ev.item;
      const r = it.result || it.status || 'pending';
      const pill = r === 'fail' ? _sevPill(it.severity) : { fill: _resultFill(r), text: _resultColor(r) };
      const nPhotos = (it.photos || []).length + _visibleInstances(it).reduce((n, x) => n + (x.photos || []).length, 0);
      body.push([
        { text: ev.ref, bold: true, color: PAL.headerText, fontSize: 9, alignment: 'center' },
        { text: [{ text: 'ข้อ ' + ev.no + '  ', color: PAL.naText }, _esc(it.name)], fontSize: 9 },
        { text: _esc(ev.catName), fontSize: 9, color: PAL.naText },
        { text: r === 'fail' ? _sevLabel(it.severity) : _resultLabel(r), fontSize: 9, bold: true, alignment: 'center', color: pill.text, fillColor: pill.fill },
        { text: nPhotos ? String(nPhotos) : '-', fontSize: 9, alignment: 'center', color: nPhotos ? PAL.bodyText : '#bbb' }
      ]);
    });
    return {
      table: { headerRows: 1, widths: [34, '*', 110, 62, 30], body: body, dontBreakRows: true },
      layout: {
        hLineColor: () => PAL.innerBorder, vLineColor: () => PAL.innerBorder,
        hLineWidth: () => 0.5, vLineWidth: () => 0.5,
        paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 4, paddingBottom: () => 4
      },
      margin: [0, 0, 0, 16]
    };
  }
  function _evidenceSection(evList, imageMap) {
    if (!evList.length) return null;
    return {
      stack: [
        { text: 'รายการที่ไม่ผ่าน และรูปประกอบ', fontSize: 13, bold: true, color: PAL.headerText, margin: [0, 4, 0, 2] },
        { text: 'เรียงจากร้ายแรงที่สุด · รหัส D ตรงกับคอลัมน์ "รูป" ในตารางตรวจทั้งหมดด้านหลัง', fontSize: 9, color: PAL.naText, margin: [0, 0, 0, 8] },
        _evidenceSummary(evList)
      ].concat(evList.map(ev => _evidenceBlock(ev, imageMap)))
    };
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
    const sevCount = v => items.filter(i => (i.result || i.status) === 'fail' && i.severity === v).length;
    const sevSplit = [['critical', 'ร้ายแรง'], ['major', 'ปานกลาง'], ['minor', 'เล็กน้อย']]
      .map(([v, l]) => [l, sevCount(v)]).filter(x => x[1] > 0).map(x => x[0] + ' ' + x[1]).join(' · ');

    // ── Round 5: pull branding tokens ─────────────────────────
    const brand = _brand(opts.branding || opts.brand);
    const publicUrl = opts.publicUrl || opts.qrUrl || '';
    // Phase 3d (B3) + 2A — "itemId|instId" → baked plan+pin data URL.
    const planPinMap = opts.planPinMap || {};
    // 2A — the ตำแหน่ง column appears only when the inspection uses plans.
    const planEnabled = !!opts.planEnabled;

    // Group items by category so the table reads naturally with section headers
    const byCat = {};
    items.forEach(it => {
      const c = it.category || it.categoryName || 'อื่น ๆ';
      (byCat[c] = byCat[c] || []).push(it);
    });

    // ── 2026-05-19 v4 (user feedback): corporate green palette ──
    // pdfmake renders rgba() as black/orange — all fills are now
    // explicit hex per user-supplied palette.
    const _hCell = (t, ctr) => ({ text: t, bold: true, fillColor: PAL.headerFill, color: PAL.headerText, fontSize: 10, alignment: ctr ? 'center' : undefined });
    const headerRow = [
      _hCell('#', true), _hCell('รายการ'), _hCell('ผล', true), _hCell('ระดับ', true), _hCell('หมายเหตุ')
    ];
    if (planEnabled) headerRow.push(_hCell('ตำแหน่ง', true));
    headerRow.push(_hCell('รูป', true));
    const tableBody = [headerRow];
    const colCount = planEnabled ? 7 : 6;
    // 2026-11-15 — evidence rows (fail, or any photo) get a D-reference; their
    // photos print in the defects section. Pass 1 collects them in table
    // order, then sorts worst first (critical → major → minor → no severity →
    // non-fail rows with photos) so D1 is always the most serious defect.
    const evidence = [];
    let n0 = 1;
    Object.keys(byCat).forEach(catName => {
      byCat[catName].forEach(item => {
        const r = item.result || item.status || 'pending';
        const hasPhotos = (item.photos || []).length > 0 || _visibleInstances(item).some(x => (x.photos || []).length > 0);
        if (r === 'fail' || hasPhotos) evidence.push({ no: n0, item: item, catName: catName });
        n0++;
      });
    });
    evidence.sort((a, b) => (_sevRank(a.item) - _sevRank(b.item)) || (a.no - b.no));
    const refOf = new Map();
    evidence.forEach((ev, i) => { ev.ref = 'D' + (i + 1); refOf.set(ev.item, ev.ref); });
    let no = 1;
    Object.keys(byCat).forEach(catName => {
      tableBody.push(_categoryHeaderRow(catName, brand, colCount));
      byCat[catName].forEach(item => {
        const insts = _visibleInstances(item);
        const ref = refOf.get(item) || '';
        tableBody.push(_itemRow(no++, item, imageMap, planPinMap, planEnabled, ref));
        // 2A — one sub-row per visible sub-defect point (instance).
        insts.forEach((inst, idx) => {
          tableBody.push(_instanceRow(item, inst, idx, imageMap, planPinMap, planEnabled, ref));
        });
      });
    });

    // 2026-05-28 — Free-tier watermark gating.
    // Caller (pdfReport / legacyBrowserPrint) passes opts.watermark when the
    // tenant's subscription is 'free'. We render a subtle diagonal mark so the
    // free user gets full functionality but the PDF visibly tells downstream
    // recipients (developer, owner, contractor) that this is a sample —
    // creating natural pressure to upgrade before sharing the official report.
    // Removed 2026-05-19 for "ดูไม่แพง" was for paid users; free users see it.
    // 2026-05-28 (P1) — Watermark text now includes the LINE OA handle so
    // downstream recipients see a direct contact channel. Watermark itself
    // can't be a hyperlink in pdfmake; the footer line below carries the
    // clickable upgrade URL.
    const watermarkNode = opts.watermark
      ? {
          text: 'PiChang Inspect · ตัวอย่าง — Upgrade · LINE @037phvik',
          color: '#1F4F4B',
          opacity: 0.10,
          bold: true,
          italics: false,
          fontSize: 32,
          angle: -30
        }
      : null;

    return {
      pageSize: 'A4',
      // Logo identity stays in the header band on every page. Same
      // margins kept so headers/footers line up consistently.
      pageMargins: [PAGE_MX, 72, PAGE_MX, 56],
      ...(watermarkNode ? { watermark: watermarkNode } : {}),
      defaultStyle: { font: fontFamily, fontSize: 11, color: '#111', lineHeight: 1.18 },

      content: [
        // ── Brand header: wordmark + report title + doc# ──
        // 2026-05-20: collapsed from 3-col (logo | wordmark+title | doc#)
        // to 2-col since the new wordmark SVG already contains the
        // company name + tagline. No more rendered text duplication.
        {
          columns: [
            // Wordmark (180×54, aspect ~3.3:1) + report title underneath
            {
              width: '*',
              stack: [
                _logoNode(brand.logoDataUrl, 180, 54),
                { text: brand.reportTitle || 'Inspection Report', fontSize: 10, color: brand.secondary, bold: true, margin: [2, 6, 0, 0] },
                // 2026-05-20: round label per ADR-001 follow-up — inspector
                // knows which inspection round this report covers. Format
                // is "Round N" for follow-ups, "Round N — Final" once the
                // inspection has been promoted to Final.
                {
                  text: 'รอบที่ ' + (Number(insp.round) || 1) + (insp.isFinal ? ' — Final' : ''),
                  fontSize: 11,
                  bold: true,
                  color: insp.isFinal ? '#15803d' : brand.primary,
                  margin: [2, 6, 0, 0]
                }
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
        // 2026-05-20: result banner — colored block under the divider
        // making the verdict obvious at a glance. Hides on pending /
        // unknown so unprinted drafts don't show a misleading badge.
        // 2026-05-21: superseded override — if this round has been
        // replaced by a newer round (unit.currentRound > insp.round),
        // force the banner to a red "ไม่ผ่าน — ตรวจรอบถัดไปแล้ว"
        // regardless of the round's own overallResult. Reason: a R1
        // with overallResult=conditional_pass that already has an R2
        // running is, in practice, a fail — the inspector judged it
        // wasn't ready and started over.
        (function () {
          const unitRound = Number(u.currentRound) || 0;   // shown in the banner label
          const isSuperseded = _isSupersededRound(insp, u);
          const r = insp.overallResult || insp.overallStatus;
          if (isSuperseded) {
            const banner = {
              table: {
                widths: ['*'],
                body: [[
                  { text: 'ไม่ผ่าน — ตรวจในรอบที่ ' + (unitRound) + ' แล้ว',
                    bold: true, fontSize: 12, color: '#991b1b', fillColor: '#fee2e2',
                    margin: [10, 6, 10, 6], border: [false, false, false, false] }
                ]]
              },
              layout: 'noBorders',
              margin: [0, 0, 0, 12]
            };
            return banner;
          }
          if (!r || r === 'pending') return { text: '', margin: [0, 0, 0, 0] };
          // 2026-05-29 — Removed text icons (✕ ⚠ ✓). Sarabun TTF does
          // NOT contain glyphs for U+2713 ✓, U+2715 ✕, or U+26A0 ⚠ —
          // pdfmake doesn't auto-fall-back, so they rendered as □ tofu.
          // Background colour + bold uppercase status word is the visual
          // cue. Verified via cmap probe — see versions/preFix_pdfTofuIcons_20260529.
          const palette = r === 'fail'
            ? { bg: '#fee2e2', fg: '#991b1b', label: 'ไม่ผ่าน — ต้องตรวจรอบถัดไป' }
            : r === 'conditional_pass'
              ? { bg: '#fef3c7', fg: '#92400e', label: 'ผ่านมีเงื่อนไข — มี defect ค้าง' }
              : { bg: '#dcfce7', fg: '#15803d', label: 'ผ่าน — รับมอบสมบูรณ์' };
          const banner = {
            table: {
              widths: ['*'],
              body: [[
                { text: palette.label, bold: true, fontSize: 12, color: palette.fg, fillColor: palette.bg,
                  margin: [10, 6, 10, 6], border: [false, false, false, false] }
              ]]
            },
            layout: 'noBorders',
            margin: [0, 0, 0, 12]
          };
          return banner;
        })(),
        // ── Unit info (top-info palette) ──
        // 2026-05-22 — Added two rows: ผู้รับมอบ/ผู้แก้ไข and
        // เลขมิเตอร์น้ำ/เลขมิเตอร์ไฟ. The date column now uses the
        // DD/MM/YY formatter instead of the raw ISO field.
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
                { text: _formatDateShort(insp.inspectedAt), color: PAL.bodyText }
              ],
              [
                { text: 'ผู้รับมอบ\n(Owner)', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _resolveOwnerName(insp), color: PAL.bodyText },
                { text: 'ผู้รับผิดชอบแก้ไข\n(Responsible for Rectification)', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText, fontSize: 9 },
                { text: _esc((insp && insp.repairAssignee) || '-'), color: PAL.bodyText }
              ],
              [
                { text: 'เลขมิเตอร์น้ำ\n(Water meter)', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _meterReading(insp, items, 'waterStart', 'p07'), color: PAL.bodyText },
                { text: 'เลขมิเตอร์ไฟ\n(Electric meter)', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _meterReading(insp, items, 'electricStart', 'e07'), color: PAL.bodyText }
              ],
              [
                { text: 'ขั้นตอน', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                { text: _stageLabel(insp.handoverStage), color: PAL.bodyText },
                { text: 'ผลรวม', fillColor: PAL.topInfoFill, bold: true, color: PAL.topInfoText },
                (function () {
                  // superseded round shows FAIL in the ผลรวม cell too — same
                  // single-source predicate as the banner override above.
                  // 2026-11-15 — derive from the items when overallResult is
                  // missing, so the header never says "รอตรวจ" next to "รอตรวจ 0".
                  const derived = fail > 0 ? 'fail' : (pending > 0 ? 'pending' : 'pass');
                  const effective = _isSupersededRound(insp, u) ? 'fail' : (insp.overallResult || derived);
                  return {
                    text: _resultLabel(effective),
                    color: _resultColor(effective),
                    fillColor: _resultFill(effective),
                    bold: true
                  };
                })()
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
            { text: 'ผ่าน ' + pass, fontSize: 10, color: '#15803d', bold: true, alignment: 'center' },
            { text: 'ไม่ผ่าน ' + fail + (sevSplit ? ' (' + sevSplit + ')' : ''), fontSize: 10, color: '#dc2626', bold: true, alignment: 'center', width: 'auto' },
            { text: 'ไม่มีจุดนี้ ' + na,    fontSize: 10, color: '#64748b', bold: true, alignment: 'center' },
            { text: 'รอตรวจ ' + pending, fontSize: 10, color: '#d97706', bold: true, alignment: 'right' }
          ],
          margin: [0, 0, 0, 12]
        },
        // ── Defects first (2026-11-15) ── owners / tenants / contractors want
        // the failed items with large photos before the full checklist.
        _evidenceSection(evidence, imageMap),
        evidence.length ? { text: 'รายการตรวจทั้งหมด', fontSize: 13, bold: true, color: PAL.headerText, margin: [0, 8, 0, 8], pageBreak: 'before' } : null,
        // ── Items table ──
        // headerRows: 1 + keepWithHeaderRows + dontBreakRows make
        // pdfmake repeat the header row on every page and keep
        // single rows from splitting across page breaks.
        {
          table: {
            headerRows: 1,
            widths: planEnabled ? [18, '*', 40, 46, 100, 100, REF_COL_W] : [18, '*', 40, 46, 150, REF_COL_W],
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
        _qrBlock(publicUrl, brand, insp.workflowStatus),
        // ── Signatures ──
        _signatureSection(insp, imageMap, brand)
      ].filter(Boolean),

      // ── Footer ── (brand-aware)
      footer: function (currentPage, pageCount) {
        const footerText = _templateText(brand.footerText, brand, {
          documentId: insp.id || '-',
          page: currentPage,
          pages: pageCount
        });
        // 2026-05-28 (P1) — Free-tier upgrade nudge in the footer.
        // Only renders when watermark is active (= subscription === 'free'
        // OR no tenant membership). pdfmake supports `link:` on text nodes
        // → opens default browser to LINE OA. The watermark across the
        // page tells WHO this PDF is from; the footer says HOW to upgrade.
        const stack = [
          { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 531, y2: 0, lineWidth: 0.6, lineColor: '#D8E5E2' }], margin: [0, 0, 0, 6] },
          {
            columns: [
              { width: '*', text: footerText, fontSize: 8, color: '#64748b', characterSpacing: 0.25 },
              { width: 'auto', text: 'Doc ' + _esc(insp.id || '-') + ' · ' + currentPage + ' / ' + pageCount, fontSize: 8, color: '#64748b', alignment: 'right' }
            ]
          }
        ];
        if (opts.watermark) {
          stack.push({
            text: [
              { text: 'PDF นี้สร้างด้วย Free plan — ', fontSize: 8, color: '#7A5A00' },
              {
                text: 'อัปเกรดเพื่อปลดลายน้ำ → LINE @037phvik',
                fontSize: 8,
                color: '#06C755',
                bold: true,
                link: 'https://line.me/R/ti/p/@037phvik?text=' +
                      encodeURIComponent('สวัสดีครับ สอบถามแพ็คเกจปลดลายน้ำใน PDF ครับ')
              }
            ],
            margin: [0, 4, 0, 0],
            alignment: 'center'
          });
        }
        return { margin: [32, 8, 32, 0], stack: stack };
      }
    };
  }

  root.PdfDocDef = { buildDocDefinition };
})(typeof window !== 'undefined' ? window : globalThis);
