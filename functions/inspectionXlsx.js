// ============================================================
//  Phase 2B-1 — PURE Excel workbook builder (server-side).
//
//  NO Firebase, NO signing, NO network. Takes inspection data +
//  ALREADY-FETCHED image buffers and returns a real .xlsx Buffer with
//  embedded photos, one row per defect point. The Cloud Function
//  (cloudFn_exportInspectionExcel, Phase 2B-2) owns the impure parts:
//  auth, Firestore read, Storage download, sharp downscale, upload, and
//  getSignedUrl. Keeping this builder pure makes the hard core
//  (ExcelJS + embedded images) unit-testable in node with zero infra.
//
//  Column layout MIRRORS the Phase 2A client export (inspectionExcel.js)
//  so the server "full export" matches the quick client export — except
//  the "ภาพ" column holds EMBEDDED images instead of links.
// ============================================================

const ExcelJS = require('exceljs');

const SEVERITY_LABEL = { critical: 'วิกฤต', major: 'สำคัญ', minor: 'เล็กน้อย' };
// The "ตำแหน่งบนแบบ" (plan location) column is APPENDED only when the inspection
// has the plan-pin feature toggled on (data.planEnabled). When plans aren't
// used the export must not carry an empty location column.
const BASE_HEADERS = ['#', 'หมวด', 'รายการ', 'จุดที่', 'ผล', 'ระดับ', 'หมายเหตุ', 'Force Pass', 'ภาพ'];
const BASE_WIDTHS = [5, 14, 22, 7, 7, 9, 28, 14, 30];
const PLAN_HEADER = 'ตำแหน่งบนแบบ';
const PLAN_WIDTH = 16;
const HEADERS = BASE_HEADERS.concat([PLAN_HEADER]); // full layout (back-compat export)
const IMG_COL0 = 8;            // 0-based index of the 'ภาพ' column (9th)
const PLAN_COL0 = 9;           // 0-based index of the 'ตำแหน่งบนแบบ' column (10th, plan-on only)
const IMG_W = 88, IMG_H = 66;  // px per embedded photo thumbnail
const PLAN_W = 104, PLAN_H = 74; // px per embedded plan-with-pin thumbnail
const ROW_H = 52;              // row height (points) ≈ fits IMG_H
const PLAN_ROW_H = 80;         // taller row when a plan thumbnail + floor label are present

function _cell(v) { return (v == null ? '' : String(v)); }
function _normExt(e) {
  e = String(e || 'jpeg').toLowerCase().replace('jpg', 'jpeg');
  return (e === 'jpeg' || e === 'png' || e === 'gif') ? e : 'jpeg';
}

// data = {
//   sheetName?, meta?: [{label, value}],
//   points: [{ no, category, categoryLabel, name, pointNo, result,
//              severity, note, forcePass, photoIds: [], planKey? }],
//   images: { [photoId]: { buffer: Buffer|Uint8Array, extension: 'jpeg'|'png' } },
//   planImages: { [planKey]: { buffer, extension: 'jpeg', label } }
// }
// → Promise<Buffer> (a valid .xlsx)
async function buildInspectionWorkbook(data) {
  data = data || {};
  const planEnabled = !!data.planEnabled;   // append the plan-location column only when plans are in use
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PiChang Inspect';
  const ws = wb.addWorksheet(data.sheetName || 'Inspection');

  const headers = planEnabled ? BASE_HEADERS.concat([PLAN_HEADER]) : BASE_HEADERS;
  const widths = planEnabled ? BASE_WIDTHS.concat([PLAN_WIDTH]) : BASE_WIDTHS;
  // 2026-06-07 — widths only; the header row is placed manually so an OPTIONAL
  // brand logo can sit in a top band above it. No logo → header at row 1 (legacy
  // behaviour, existing tests unchanged). Logo present → row 1 = logo band, header
  // at row 2. The data loop anchors photos/plans by row.number so it stays correct
  // either way. data.logo = { buffer, width, height, extension } already fitted
  // (aspect-preserved) by the caller — we never set both a fixed width AND height
  // that would distort it; the caller computed contained dims.
  ws.columns = widths.map(function (w) { return { width: w || 12 }; });

  const logo = (data.logo && data.logo.buffer) ? data.logo : null;
  let headerRowNum = 1;
  if (logo) {
    ws.getRow(1).height = 40;
    try {
      const logoImgId = wb.addImage({ buffer: logo.buffer, extension: logo.extension || 'png' });
      ws.addImage(logoImgId, {
        tl: { col: 0.1, row: 0.1 },
        ext: { width: logo.width || 140, height: logo.height || 40 },
        editAs: 'oneCell',
      });
    } catch (e) { /* non-fatal — export proceeds without the logo */ }
    headerRowNum = 2;
  }
  const headerRow = ws.getRow(headerRowNum);
  headers.forEach(function (h, i) { headerRow.getCell(i + 1).value = h; });
  headerRow.font = { bold: true };

  const images = data.images || {};
  const planImages = data.planImages || {};
  (data.points || []).forEach(function (p) {
    const sev = p.result === 'fail'
      ? (SEVERITY_LABEL[p.severity] || p.severity || '-')
      : '-';
    // The plan thumbnail for this point (Fail item that has a placed pin). The
    // floor label is written as the cell TEXT so it survives even if the image
    // anchor fails — and matches the PDF's "image + floor label" cell.
    const plan = planEnabled && p.planKey && planImages[p.planKey] && planImages[p.planKey].buffer
      ? planImages[p.planKey] : null;
    const cells = [
      _cell(p.no), _cell(p.categoryLabel || p.category), _cell(p.name),
      _cell(p.pointNo), _cell(p.result), sev, _cell(p.note),
      _cell(p.forcePass), '',                   // 'ภาพ' (photos anchored below)
    ];
    if (planEnabled) cells.push(plan ? _cell(plan.label) : ''); // 'ตำแหน่งบนแบบ'
    const row = ws.addRow(cells);
    row.alignment = { vertical: 'top', wrapText: true };

    const ids = (p.photoIds || []).filter(function (id) {
      return images[id] && images[id].buffer;
    });
    const rowIdx0 = row.number - 1;
    if (ids.length || plan) {
      ws.getRow(row.number).height = plan ? PLAN_ROW_H : ROW_H;
    }
    if (ids.length) {
      ids.forEach(function (id, k) {
        const media = images[id];
        const imgId = wb.addImage({
          buffer: media.buffer,
          extension: _normExt(media.extension),
        });
        // Lay thumbnails left→right inside the wide image column.
        ws.addImage(imgId, {
          tl: { col: IMG_COL0 + k * 0.5, row: rowIdx0 + 0.05 },
          ext: { width: IMG_W, height: IMG_H },
          editAs: 'oneCell',
        });
      });
    }
    if (plan) {
      const planId = wb.addImage({
        buffer: plan.buffer,
        extension: _normExt(plan.extension),
      });
      // Anchor below the floor-label text (top of the cell) so both show.
      ws.addImage(planId, {
        tl: { col: PLAN_COL0 + 0.02, row: rowIdx0 + 0.30 },
        ext: { width: PLAN_W, height: PLAN_H },
        editAs: 'oneCell',
      });
    }
  });

  const out = await wb.xlsx.writeBuffer();
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}

module.exports = { buildInspectionWorkbook: buildInspectionWorkbook, HEADERS: HEADERS };
