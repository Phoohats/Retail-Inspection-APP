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

  // Default Anvinest logo — official wordmark (267×81, aspect ~3.3:1).
  // Fed to pdfmake's `svg:` property which renders SVG natively;
  // raster (PNG/JPG) uploads go through `image:` instead.
  // Updated 2026-05-20 — replaced earlier arch-mark approximation with
  // the canonical company wordmark provided by branding owner. Source:
  // assets/img/anvinest-logo.svg in this repo.
  const DEFAULT_LOGO_SVG_RAW =
    '<svg viewBox="0 0 267 81" xmlns="http://www.w3.org/2000/svg">'
    + '<path d="M24.3248 51.0184C24.3248 51.0184 26.6162 55.4524 27.909 58.0442H31.9285L21.7774 38.8091H20.8558L10.9863 58.0442H12.548L15.9019 51.0184H24.3376H24.3248ZM20.0365 42.6586L23.9536 50.2307H16.2219L20.0365 42.6586Z" fill="#04403D"/>'
    + '<path d="M65.5816 58.0442V38.8091H64.2631V52.9495L51.0783 38.8091H47.2124V58.0442H48.3389V40.791L64.6856 58.0442H65.5816Z" fill="#04403D"/>'
    + '<path d="M101.668 38.8091L93.6806 54.5503L85.1168 38.8091H81.3149L91.722 58.0442H93.0405L103.089 38.8091H101.668Z" fill="#04403D"/>'
    + '<path d="M122.546 38.8091H118.821V58.0442H122.546V38.8091Z" fill="#04403D"/>'
    + '<path d="M160.154 58.0442V38.8091H158.823V52.9495L145.638 38.8091H141.785V58.0442H142.912V40.791L159.246 58.0442H160.154Z" fill="#04403D"/>'
    + '<path d="M192.374 38.8091H178.216V58.0442H192.31V57.1675H181.98V48.3377H188.79V47.5119H181.98V39.6603H192.374V38.8091Z" fill="#04403D"/>'
    + '<path d="M213.445 57.9806C215.647 58.1839 217.503 57.8409 218.949 56.9642C220.383 56.0876 221.215 54.8679 221.433 53.3052C221.561 52.327 221.394 51.4249 220.959 50.5991C220.511 49.7733 219.884 49.1381 219.039 48.6299C218.22 48.1344 216.875 47.4483 215.019 46.5844C213.15 45.7205 211.832 44.9455 211.102 44.2721C210.424 43.6369 210.129 42.9 210.245 42.0869C210.309 41.4389 210.693 40.8545 211.384 40.2955C212.075 39.8 213.061 39.6095 214.328 39.7111C215.672 39.8254 216.837 40.3082 217.759 41.1721C217.976 41.3627 218.156 41.566 218.501 41.998L219.461 41.3754C218.501 40.359 217.746 39.8 216.978 39.5078C216.146 39.1775 215.237 38.9742 214.251 38.8853C212.485 38.7328 210.949 39.0504 209.694 39.8254C208.427 40.6131 207.723 41.6422 207.531 42.9762C207.403 43.8147 207.569 44.6533 208.004 45.441C208.414 46.2414 209.067 46.9274 209.963 47.4864C210.859 48.0582 212.203 48.7442 213.842 49.4684C215.8 50.345 217.08 51.0946 217.733 51.7553C218.386 52.3905 218.668 53.1782 218.552 54.0802C218.45 54.9442 217.912 55.7064 216.965 56.3544C215.954 57.015 214.687 57.2564 213.278 57.0786C211.013 56.7864 209.745 56.0495 207.761 53.8388L206.929 54.5757C208.388 56.3163 211.141 57.7392 213.432 57.9298L213.445 57.9806Z" fill="#04403D"/>'
    + '<path d="M256.469 38.8345H233.222V39.6603H243.079V58.0441H246.804V39.6603H256.469V38.8345Z" fill="#04403D"/>'
    + '<path d="M60.0762 77.6989V72.2104H62.3931C63.2508 72.2104 63.878 72.4264 64.2749 72.8584C64.6717 73.2904 64.8765 74.0018 64.8765 74.9928C64.8765 75.933 64.6845 76.619 64.2877 77.051C63.9036 77.4829 63.2636 77.6989 62.3931 77.6989H60.0762ZM60.8314 77.1526H62.2523C62.6747 77.1526 63.0204 77.0891 63.2892 76.9748C63.5708 76.8604 63.7756 76.6444 63.9164 76.3268C64.0572 76.0092 64.1212 75.5645 64.1212 74.9801C64.1212 74.3957 64.0572 73.951 63.9292 73.6207C63.8012 73.2904 63.6092 73.0744 63.3276 72.9473C63.0588 72.8203 62.7003 72.7568 62.2523 72.7568H60.8314V77.1526Z" fill="#04403D"/>'
    + '<path d="M68.1021 77.6984V72.21H72.1087V72.769H68.8573V74.6874H71.7759V75.2337H68.8573V77.1648H72.1087V77.7111H68.1021V77.6984Z" fill="#04403D"/>'
    + '<path d="M77.2554 77.6984L75.0024 72.21H75.7833L77.6906 76.987L79.5979 72.21H80.3788L78.1386 77.6984H77.2554Z" fill="#04403D"/>'
    + '<path d="M83.4502 77.6984V72.21H87.4569V72.769H84.2054V74.6874H87.124V75.2337H84.2054V77.1648H87.4569V77.7111H83.4502V77.6984Z" fill="#04403D"/>'
    + '<path d="M90.6836 77.6984V72.21H91.4388V77.1521H94.6007V77.6984H90.6964H90.6836Z" fill="#04403D"/>'
    + '<path d="M99.8867 77.7874C98.9651 77.7874 98.2738 77.5587 97.8258 77.1141C97.3778 76.6567 97.1602 75.9452 97.1602 74.967C97.1602 73.9887 97.3906 73.2645 97.8258 72.8198C98.2738 72.3625 98.9651 72.1465 99.8867 72.1465C100.808 72.1465 101.512 72.3752 101.948 72.8198C102.396 73.2772 102.613 73.9887 102.613 74.967C102.613 75.9452 102.396 76.6694 101.948 77.1141C101.5 77.5714 100.808 77.7874 99.8867 77.7874ZM99.8867 77.1903C100.335 77.1903 100.706 77.1141 101 76.9743C101.295 76.8346 101.512 76.5932 101.653 76.2755C101.794 75.9452 101.871 75.5133 101.871 74.9542C101.871 74.3952 101.794 73.9633 101.653 73.6329C101.512 73.3026 101.295 73.0739 101 72.9342C100.706 72.7944 100.335 72.7182 99.8867 72.7182C99.4387 72.7182 99.0675 72.7944 98.7731 72.9342C98.4786 73.0739 98.261 73.3153 98.1202 73.6329C97.9794 73.9633 97.9026 74.3952 97.9026 74.9542C97.9026 75.5133 97.9794 75.9452 98.1202 76.2755C98.261 76.6059 98.4786 76.8346 98.7731 76.9743C99.0675 77.1141 99.4387 77.1903 99.8867 77.1903Z" fill="#04403D"/>'
    + '<path d="M105.839 77.6984V72.21H108.336C109.001 72.21 109.488 72.3751 109.795 72.7054C110.102 73.0358 110.268 73.455 110.268 73.9886C110.268 74.5222 110.089 74.9415 109.744 75.2591C109.385 75.564 108.912 75.7292 108.31 75.7292H106.595V77.7111H105.839V77.6984ZM106.582 75.1702H108.169C108.617 75.1702 108.937 75.0685 109.168 74.8526C109.385 74.6366 109.5 74.3571 109.5 73.9886C109.5 73.6075 109.398 73.3026 109.18 73.0866C108.963 72.8706 108.643 72.769 108.208 72.769H106.569V75.1702H106.582Z" fill="#04403D"/>'
    + '<path d="M113.302 77.6984V72.21H114.109L116.118 76.0214L118.128 72.21H118.935V77.6984H118.192V73.3026L116.374 76.7456H115.862L114.045 73.3026V77.6984H113.302Z" fill="#04403D"/>'
    + '<path d="M122.339 77.6984V72.21H126.346V72.769H123.095V74.6874H126.013V75.2337H123.095V77.1648H126.346V77.7111H122.339V77.6984Z" fill="#04403D"/>'
    + '<path d="M129.56 77.6984V72.21H130.238L133.617 76.6312V72.21H134.373V77.6984H133.681L130.315 73.2899V77.6984H129.56Z" fill="#04403D"/>'
    + '<path d="M139.378 77.6984V72.7563H137.406V72.1973H142.104V72.7563H140.133V77.6984H139.378Z" fill="#04403D"/>'
    + '<path d="M150.667 77.6984V72.21H153.164C153.829 72.21 154.316 72.3751 154.623 72.7054C154.93 73.0358 155.097 73.455 155.097 73.9886C155.097 74.5222 154.917 74.9415 154.572 75.2591C154.213 75.564 153.74 75.7292 153.138 75.7292H151.423V77.7111H150.667V77.6984ZM151.423 75.1702H153.01C153.458 75.1702 153.778 75.0685 154.009 74.8526C154.226 74.6366 154.341 74.3571 154.341 73.9886C154.341 73.6075 154.239 73.3026 154.021 73.0866C153.804 72.8706 153.484 72.769 153.048 72.769H151.41V75.1702H151.423Z" fill="#04403D"/>'
    + '<path d="M157.235 77.6984L159.488 72.21H160.372L162.612 77.6984H161.844L161.216 76.1866H158.643L158.016 77.6984H157.235ZM158.771 75.6403H161.076L159.911 72.8198L158.759 75.6403H158.771Z" fill="#04403D"/>'
    + '<path d="M165.543 77.6984V72.21H168.141C168.781 72.21 169.242 72.3624 169.537 72.6673C169.831 72.9722 169.972 73.3915 169.972 73.9124C169.972 74.319 169.869 74.6493 169.652 74.9161C169.434 75.1829 169.127 75.3608 168.704 75.4497C168.833 75.5132 168.922 75.5894 168.986 75.6784C169.05 75.7673 169.114 75.8817 169.178 76.0341L169.946 77.6857H169.178L168.423 76.0849C168.346 75.9198 168.244 75.7927 168.128 75.7165C168.013 75.6403 167.808 75.6021 167.527 75.6021H166.272V77.673H165.517L165.543 77.6984ZM166.298 75.0812H167.936C168.333 75.0812 168.653 74.9923 168.884 74.8017C169.114 74.6112 169.229 74.319 169.229 73.9124C169.229 73.1501 168.833 72.7563 168.039 72.7563H166.298V75.0812Z" fill="#04403D"/>'
    + '<path d="M174.656 77.6984V72.7563H172.685V72.1973H177.383V72.7563H175.412V77.6984H174.656Z" fill="#04403D"/>'
    + '<path d="M180.277 77.6984V72.21H180.955L184.335 76.6312V72.21H185.09V77.6984H184.399L181.032 73.2899V77.6984H180.277Z" fill="#04403D"/>'
    + '<path d="M188.481 77.6984V72.21H192.488V72.769H189.236V74.6874H192.155V75.2337H189.236V77.1648H192.488V77.7111H188.481V77.6984Z" fill="#04403D"/>'
    + '<path d="M195.715 77.6984V72.21H198.313C198.953 72.21 199.414 72.3624 199.708 72.6673C200.003 72.9722 200.144 73.3915 200.144 73.9124C200.144 74.319 200.041 74.6493 199.824 74.9161C199.606 75.1829 199.299 75.3608 198.876 75.4497C199.004 75.5132 199.094 75.5894 199.158 75.6784C199.222 75.7673 199.286 75.8817 199.35 76.0341L200.118 77.6857H199.35L198.595 76.0849C198.518 75.9198 198.416 75.7927 198.3 75.7165C198.185 75.6403 197.98 75.6021 197.699 75.6021H196.444V77.673H195.689L195.715 77.6984ZM196.457 75.0812H198.096C198.492 75.0812 198.812 74.9923 199.043 74.8017C199.273 74.6112 199.388 74.319 199.388 73.9124C199.388 73.1501 198.992 72.7563 198.198 72.7563H196.457V75.0812Z" fill="#04403D"/>'
    + '<path d="M205.097 77.7874C204.368 77.7874 203.766 77.6985 203.318 77.5334V76.9108C203.574 76.9997 203.856 77.076 204.137 77.1141C204.432 77.1649 204.726 77.1903 205.033 77.1903C205.558 77.1903 205.955 77.1268 206.224 76.987C206.493 76.8473 206.621 76.6186 206.621 76.2629C206.621 76.0469 206.569 75.869 206.454 75.742C206.352 75.6149 206.173 75.5006 205.929 75.4116C205.686 75.3227 205.353 75.2338 204.944 75.1448C204.291 74.9924 203.843 74.8018 203.574 74.5731C203.305 74.3317 203.177 74.0268 203.177 73.6203C203.177 73.1502 203.356 72.7818 203.715 72.515C204.073 72.2482 204.624 72.1084 205.366 72.1084C205.712 72.1084 206.032 72.1338 206.326 72.1719C206.621 72.2227 206.851 72.2609 207.005 72.3117V72.9215C206.787 72.8453 206.544 72.7945 206.288 72.7563C206.032 72.7182 205.763 72.6928 205.481 72.6928C204.982 72.6928 204.598 72.7563 204.317 72.8961C204.048 73.0358 203.907 73.2645 203.907 73.6076C203.907 73.7981 203.958 73.9506 204.048 74.0649C204.137 74.1793 204.304 74.2809 204.534 74.3571C204.765 74.4461 205.072 74.5223 205.481 74.6112C205.968 74.7129 206.339 74.8526 206.608 75.0051C206.877 75.1575 207.069 75.3354 207.184 75.5387C207.299 75.742 207.35 75.9707 207.35 76.2375C207.35 76.7202 207.158 77.0887 206.774 77.3555C206.39 77.6223 205.827 77.7493 205.072 77.7493L205.097 77.7874Z" fill="#04403D"/>'
    + '<path d="M163.637 20.8572L190.16 2.90527H179.216L155.214 19.4977H153.576L129.74 2.90527H103.819L77.3081 20.8572H88.24L112.242 4.26469H113.66L137.728 20.8572H163.637Z" fill="#04403D"/>'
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

  // 2026-05-22 — Format an inspection-date value as DD/MM/YY for the
  // report header. Accepts:
  //   • ISO date strings "YYYY-MM-DD..." (extracts without Date so the
  //     UTC-midnight + Asia/Bangkok offset bug can't shift the day)
  //   • Anything Date.parse() understands
  //   • Pre-formatted display strings (returned untouched)
  function _formatDateShort(value) {
    if (!value) return '-';
    const s = String(value);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[3] + '/' + m[2] + '/' + m[1].slice(-2);
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yy = String(d.getFullYear() % 100).padStart(2, '0');
      return dd + '/' + mm + '/' + yy;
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
    // 2026-05-29 — Dropped leading '▸' (U+25B8 BLACK RIGHT-POINTING SMALL
    // TRIANGLE). Sarabun TTF (registered as the PDF font) has no glyph
    // for U+25B8 → pdfmake rendered it as □ tofu. The opaque fill colour
    // + bold + upper-case characterSpacing already provide the section-
    // header visual cue; the bullet was decorative. Verified via cmap
    // probe — see commit message + versions/preFix_pdfTofuIcons_20260529.
    return [{
      text: _esc(catName),
      colSpan: 6,
      fillColor: PAL.sectionFill,
      bold: true,
      color: PAL.sectionText,
      margin: [10, 6, 4, 6],
      fontSize: 10,
      characterSpacing: 0.5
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


  function _qrBlock(url, brand) {
    if (!url) return null;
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
    const brand = _brand(opts.branding || opts.brand);
    const publicUrl = opts.publicUrl || opts.qrUrl || '';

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
      pageMargins: [32, 72, 32, 56],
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
          const inspRound = Number(insp.round) || 1;
          const unitRound = Number(u.currentRound) || 0;
          const isSuperseded = unitRound > inspRound;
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
                  // 2026-05-21: superseded round shows FAIL in the
                  // ผลรวม cell too — matches the banner override above.
                  const inspRoundLocal = Number(insp.round) || 1;
                  const unitRoundLocal = Number(u.currentRound) || 0;
                  const isSupersededLocal = unitRoundLocal > inspRoundLocal;
                  const effective = isSupersededLocal ? 'fail' : (insp.overallResult || 'pending');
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
        _qrBlock(publicUrl, brand),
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
