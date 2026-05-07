'use strict';
// fix_testdriven.js  — fixes from live browser test session 2026-05-07
// Run: node scripts/fix_testdriven.js

const fs   = require('fs');
const path = require('path');
const inspPath = path.join(__dirname, '..', 'inspect.html');

let src = fs.readFileSync(inspPath, 'utf8');

// ── paren-aware fn boundary finder ──────────────────────────────────────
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

// ════════════════════════════════════════════════════════════════════════
// FIX 1: renderChecklist — defensive catId default + null guard for cat
// ════════════════════════════════════════════════════════════════════════
//  OLD: function renderChecklist(catId) {
//         if (catId === '__custom__') { ...
//         const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);
//         ...
//         <div class="check-head"><span>${cat.icon ...  // CRASH if cat==undefined
//
//  FIX: default catId to activeCatId; guard cat not-found
const RC_MARKER = 'function renderChecklist(catId) {';
const rcStart = src.indexOf(RC_MARKER);
if (rcStart === -1) { console.error('FAIL: renderChecklist not found'); process.exit(1); }

// Insert default + guard right after opening brace
const rcBraceIdx = src.indexOf('{', rcStart + RC_MARKER.length - 1);
const INSERT_DEFAULT = '\n  catId = catId || activeCatId; // default to current tab\n  ';

// Find '  if (catId === \'__custom__\')' line
const CUSTOM_CHECK = "  if (catId === '__custom__') {";
const customCheckIdx = src.indexOf(CUSTOM_CHECK, rcStart);
if (customCheckIdx === -1) { console.error('FAIL: __custom__ check not found in renderChecklist'); process.exit(1); }

// Insert the default line just before the __custom__ check
src = src.slice(0, customCheckIdx) + INSERT_DEFAULT + src.slice(customCheckIdx);
console.log('FIX-1a: catId default injected into renderChecklist');

// Now fix the cat null crash: change the cat lookup line to guard
// Old: const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);
// New: const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);
//      if (!cat) { document.getElementById('checklistArea').innerHTML = ''; return; }
const CAT_LOOKUP = "  const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);";
const catLookupIdx = src.indexOf(CAT_LOOKUP, rcStart);
if (catLookupIdx === -1) { console.error('FAIL: cat lookup not found'); process.exit(1); }
const CAT_LOOKUP_NEW = [
  "  const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);",
  "  if (!cat) { document.getElementById('checklistArea').innerHTML = ''; return; } // guard unknown catId"
].join('\n');
src = src.replace(CAT_LOOKUP, CAT_LOOKUP_NEW);
console.log('FIX-1b: cat null guard added to renderChecklist');

// ════════════════════════════════════════════════════════════════════════
// FIX 2: exportThisInspection — category Thai name + workflowStatus Thai
// ════════════════════════════════════════════════════════════════════════
const ETI_MARKER = 'function exportThisInspection()';
const etiStart = src.indexOf(ETI_MARKER);
if (etiStart === -1) { console.error('FAIL: exportThisInspection not found'); process.exit(1); }
const etiEnd = findFnEnd(src, etiStart);

// Replace raw category with Thai name using categoryName() helper
// Old:  '<td>' + escapeHtml(item.category || '') + '</td>' +
// New:  '<td>' + escapeHtml(categoryName(item.category) || item.category || '') + '</td>' +
const OLD_CAT_COL = "        '<td>' + escapeHtml(item.category || '') + '</td>' +";
const NEW_CAT_COL = "        '<td>' + escapeHtml(categoryName(item.category) || item.category || '') + '</td>' +";
if (src.indexOf(OLD_CAT_COL) > -1) {
  src = src.replace(OLD_CAT_COL, NEW_CAT_COL);
  console.log('FIX-2a: category column now uses Thai name in exportThisInspection');
} else {
  console.warn('WARN-2a: category column pattern not found — skipping');
}

// Add workflowStatus Thai label map + replace both occurrences
// We need to add a map and use it. Find the resultLabel declaration inside exportThisInspection
const OLD_RESULT_LABEL = "  var resultLabel = { pass: 'ผ่าน', fail: 'ไม่ผ่าน', conditional_pass: 'ผ่านมีเงื่อนไข', na: 'N/A', pending: 'รอตรวจ' };";
const NEW_RESULT_LABEL = [
  "  var resultLabel = { pass: 'ผ่าน', fail: 'ไม่ผ่าน', conditional_pass: 'ผ่านมีเงื่อนไข', na: 'N/A', pending: 'รอตรวจ' };",
  "  var statusLabel  = { draft: 'ร่าง', submitted: 'ส่งตรวจแล้ว', final: 'เสร็จสิ้น' };"
].join('\n');

// Find within etiStart scope
const rlIdx = src.indexOf(OLD_RESULT_LABEL, etiStart);
if (rlIdx > -1 && rlIdx < findFnEnd(src, etiStart)) {
  src = src.replace(OLD_RESULT_LABEL, NEW_RESULT_LABEL);
  console.log('FIX-2b: statusLabel map added to exportThisInspection');
} else {
  console.warn('WARN-2b: resultLabel not found inside exportThisInspection — skipping statusLabel');
}

// Replace workflowStatus usage — Old: (insp.isFinal ? 'เสร็จสิ้น' : (insp.workflowStatus || ''))
// New: (statusLabel[insp.workflowStatus] || insp.workflowStatus || '')
// This appears twice (in both the empty-items row and item rows)
const OLD_STATUS_CELL = "(insp.isFinal ? 'เสร็จสิ้น' : (insp.workflowStatus || ''))";
const NEW_STATUS_CELL = "(statusLabel[insp.workflowStatus] || insp.workflowStatus || '')";
let replaced = 0;
while (src.includes(OLD_STATUS_CELL)) {
  src = src.replace(OLD_STATUS_CELL, NEW_STATUS_CELL);
  replaced++;
}
if (replaced > 0) {
  console.log('FIX-2c: workflowStatus Thai labels applied (' + replaced + ' occurrence(s))');
} else {
  console.warn('WARN-2c: workflowStatus cell pattern not found');
}

// ════════════════════════════════════════════════════════════════════════
// SAVE
// ════════════════════════════════════════════════════════════════════════
fs.writeFileSync(inspPath, src, 'utf8');
console.log('\ninspect.html saved — size:', src.length, 'bytes');
