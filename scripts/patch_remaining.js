'use strict';
// patch_remaining.js — Apply 4 remaining patches to inspect.html
// Patches: lockSigPadScroll, unlockSigPadScroll, confirmSignOff witnesses, printOrShare/buildPrintDoc

const fs = require('fs');
const path = require('path');
const inspPath = path.join(__dirname, '..', 'inspect.html');

let src = fs.readFileSync(inspPath, 'utf8');

// Paren-aware brace finder (handles default params like options = {})
function findFnEnd(src, fnStart) {
  let depth = 0, parenDepth = 0, i = fnStart, fnEnd = -1;
  let inBody = false;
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

// ── PATCH 1: lockSigPadScroll — add signOffBox overflow freeze ───────────
const lockMarker = 'function lockSigPadScroll()';
const lockStart = src.indexOf(lockMarker);
if (lockStart === -1) { console.error('FAIL: lockSigPadScroll not found'); process.exit(1); }
const lockEnd = findFnEnd(src, lockStart);

const NEW_LOCK = [
  'function lockSigPadScroll() {',
  '  sigPadScrollY = window.scrollY || document.documentElement.scrollTop || 0;',
  "  document.body.style.top = '-' + sigPadScrollY + 'px';",
  "  document.body.classList.add('sig-pad-open');",
  "  var _soBox = document.getElementById('signOffBox');",
  "  if (_soBox) _soBox.style.overflow = 'hidden';",
  "  document.addEventListener('touchmove', preventSigPadScroll, { passive: false });",
  '}'
].join('\n');

src = src.slice(0, lockStart) + NEW_LOCK + src.slice(lockEnd);
console.log('1. lockSigPadScroll patched');

// ── PATCH 2: unlockSigPadScroll — restore signOffBox overflow ───────────
const unlockMarker = 'function unlockSigPadScroll()';
const unlockStart = src.indexOf(unlockMarker);
if (unlockStart === -1) { console.error('FAIL: unlockSigPadScroll not found'); process.exit(1); }
const unlockEnd = findFnEnd(src, unlockStart);

const NEW_UNLOCK = [
  'function unlockSigPadScroll() {',
  "  document.removeEventListener('touchmove', preventSigPadScroll);",
  "  document.body.classList.remove('sig-pad-open');",
  "  document.body.style.top = '';",
  "  var _soBox = document.getElementById('signOffBox');",
  "  if (_soBox) _soBox.style.overflow = '';",
  '  if (sigPadScrollY) window.scrollTo(0, sigPadScrollY);',
  '}'
].join('\n');

src = src.slice(0, unlockStart) + NEW_UNLOCK + src.slice(unlockEnd);
console.log('2. unlockSigPadScroll patched');

// ── PATCH 3: confirmSignOff — inject witness upload loop before signData ─
// Find the exact splice point: right before 'const signData = {'
const SD_MARKER = 'const signData = {';
const sdIdx = src.indexOf(SD_MARKER);
if (sdIdx === -1) { console.error('FAIL: signData marker not found'); process.exit(1); }

// Check we haven't already added witness loop
if (src.slice(sdIdx - 400, sdIdx).includes('witnessResults')) {
  console.log('3. witness upload loop already present — skipping');
} else {
  const WITNESS_LOOP = [
    '    const witnessResults = [];',
    '    for (var _wi = 0; _wi < thirdPartySigs.length; _wi++) {',
    '      var _tw = thirdPartySigs[_wi];',
    '      if (!_tw || !_tw.blob) continue;',
    "      var _wnEl = document.getElementById('witness-name-' + _wi);",
    '      var _wName = (_wnEl ? _wnEl.value.trim() : null) || _tw.name || (\'Witness \' + (_wi + 1));',
    '      var _wSig = await uploadSignatureSafe(_tw.blob, _tw.dataUrl, \'witness\' + _wi);',
    '      witnessResults.push({',
    '        name: _wName,',
    '        signatureUrl: _wSig.downloadUrl || _wSig.url || _tw.dataUrl,',
    '        signaturePath: _wSig.storagePath || \'\'',
    '      });',
    '    }',
    '    '
  ].join('\n');
  src = src.slice(0, sdIdx) + WITNESS_LOOP + src.slice(sdIdx);
  console.log('3. confirmSignOff witness loop injected');
}

// ── PATCH 4a: showAllCatsForPrint — make sync, remove options param, remove RAF block ──
const SACFP_ASYNC = 'async function showAllCatsForPrint(options = {})';
const sacfpStart = src.indexOf(SACFP_ASYNC);
if (sacfpStart === -1) { console.error('FAIL: async showAllCatsForPrint not found'); process.exit(1); }
const sacfpEnd = findFnEnd(src, sacfpStart);
const oldFnBody = src.slice(sacfpStart, sacfpEnd);

// Remove the trailing requestAnimationFrame block that handles printing.
// Find the rAF call near end of function
const rafMarker = 'requestAnimationFrame(';
const rafIdx = oldFnBody.lastIndexOf(rafMarker);
if (rafIdx === -1) { console.error('FAIL: RAF block not found in showAllCatsForPrint'); process.exit(1); }

// The RAF block starts a few lines before. Walk back to find the full block start:
// pattern: "  // ... comment\n  requestAnimationFrame(..."
// Find the opening comment before RAF
let rafBlockStart = rafIdx;
// Look backward for the newline before any comment
const beforeRaf = oldFnBody.slice(0, rafIdx);
const lastNewline = Math.max(beforeRaf.lastIndexOf('\n'), beforeRaf.lastIndexOf('\r'));
// Check if there's a comment on the line before RAF
const lineBeforeRaf = beforeRaf.slice(lastNewline + 1);
if (lineBeforeRaf.trim().startsWith('//')) {
  // The comment is on the same line-group; go back one more line
  const prevNewline = Math.max(
    beforeRaf.slice(0, lastNewline).lastIndexOf('\n'),
    beforeRaf.slice(0, lastNewline).lastIndexOf('\r')
  );
  rafBlockStart = prevNewline + 1;
} else {
  rafBlockStart = lastNewline + 1;
}

// Remove from rafBlockStart to end of function closing brace
const newFnBody = oldFnBody.slice(0, rafBlockStart) + '}';

// Replace async keyword and options param
const syncFnBody = newFnBody
  .replace('async function showAllCatsForPrint(options = {})', 'function buildPrintDoc()');

src = src.slice(0, sacfpStart) + syncFnBody + src.slice(sacfpEnd);
console.log('4a. showAllCatsForPrint -> buildPrintDoc (sync, no RAF) done');

// ── PATCH 4b: printOrShare — call buildPrintDoc() then window.print() directly ──
const POR_MARKER = 'function printOrShare()';
const porStart = src.indexOf(POR_MARKER);
if (porStart === -1) { console.error('FAIL: printOrShare not found'); process.exit(1); }
const porEnd = findFnEnd(src, porStart);

const NEW_POR = [
  'function printOrShare() {',
  '  buildPrintDoc();',
  '  // iOS requires window.print() in the same synchronous call stack as the user gesture.',
  '  // Calling it directly here (no async, no RAF) ensures it works on iPhone/iPad.',
  "  if (/iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {",
  "    showToast('กด Share → Save to Files หรือ Print เพื่อบันทึก PDF', 'success');",
  '  }',
  '  window.print();',
  "  setTimeout(function() { var pd = document.getElementById('printDoc'); if (pd) pd.innerHTML = ''; }, 2000);",
  '}'
].join('\n');

src = src.slice(0, porStart) + NEW_POR + src.slice(porEnd);
console.log('4b. printOrShare sync fix done');

// ── Save ─────────────────────────────────────────────────────────────────
fs.writeFileSync(inspPath, src, 'utf8');
console.log('Done — inspect.html saved. File size:', src.length, 'bytes');
