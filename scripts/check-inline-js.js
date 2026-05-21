#!/usr/bin/env node
// Phase 2.5+ — guard against the failure pattern that bit us in commit
// 423131d: a syntax error inside the inline <script> block of manager.html
// stopped loadAll() before it reached renderFinal + loadAndRenderUsers,
// leaving the page perpetually "กำลังโหลด..." The npm run check:syntax
// pipeline didn't catch it because that only runs node --check on .js
// files.
//
// This script extracts every inline <script>...</script> block (no src
// attribute) from every HTML page and parses it with vm.Script. Any
// SyntaxError → exit 1. Run via npm run check:inline-js.
'use strict';
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const HTML_FILES = ['inspect.html', 'dashboard.html', 'defects.html',
                    'manager.html', 'index.html'];
const root = path.resolve(__dirname, '..');

let errors = 0;
HTML_FILES.forEach(function (fname) {
  const full = path.join(root, fname);
  if (!fs.existsSync(full)) { console.error('SKIP missing:', fname); return; }
  const html = fs.readFileSync(full, 'utf8');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
  let m, blockIdx = 0;
  while ((m = re.exec(html)) !== null) {
    blockIdx++;
    const attrs = m[1] || '';
    const body  = m[2] || '';
    if (/\bsrc\s*=/.test(attrs)) continue;
    if (body.trim().length < 5) continue;
    try {
      // eslint-disable-next-line no-new
      new vm.Script(body, { filename: fname + '#inline-' + blockIdx });
    } catch (e) {
      console.error('FAIL', fname, 'block', blockIdx + ':', e.message);
      const lineMatch = e.stack && e.stack.match(/:(\d+)/);
      if (lineMatch) {
        const lines = body.split('\n');
        const lineNo = Number(lineMatch[1]);
        for (let i = Math.max(0, lineNo - 2); i <= Math.min(lines.length - 1, lineNo + 1); i++) {
          console.error('  ' + (i + 1).toString().padStart(4) + ': ' + lines[i]);
        }
      }
      errors++;
    }
  }
});

if (errors > 0) {
  console.error('');
  console.error(errors + ' inline-JS syntax error(s) found.');
  process.exit(1);
}
console.log('OK inline JS in all HTML files parses');
