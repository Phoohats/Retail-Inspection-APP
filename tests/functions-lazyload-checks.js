// Phase 2B-2 — lock Codex's recommendation: the heavy export deps
// (exceljs, sharp, inspectionXlsx, inspectionExportModel) must be
// LAZY-required INSIDE the export handler, never at functions/index.js
// top level — otherwise EVERY function pays their load cost on cold start.
// Run: node tests/functions-lazyload-checks.js
'use strict';
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'index.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}
function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const HEAVY = ['exceljs', 'sharp', './inspectionXlsx', './inspectionExportModel'];

HEAVY.forEach(function (mod) {
  // A TOP-LEVEL require sits at column 0–2 as a const/let/var/import binding.
  // The lazy requires inside the arrow handler are indented far deeper.
  const topLevel = new RegExp(
    '^[ ]{0,2}(?:const|let|var|import)\\b[^\\n]*require\\([\'"]' + esc(mod) + '[\'"]\\)', 'm');
  ok('no-top-level-require:' + mod, !topLevel.test(src),
     'must be lazy-loaded inside the export handler, not at module top level');
});

// And they MUST still be required somewhere (the lazy path) — guards against
// someone "fixing" the rule by deleting the require entirely.
ok('lazy-exceljs-present', /require\(["']\.\/inspectionXlsx["']\)/.test(src));
ok('lazy-sharp-present', /require\(["']sharp["']\)/.test(src));
ok('lazy-model-present', /require\(["']\.\/inspectionExportModel["']\)/.test(src));

console.log('\n=== functions-lazyload: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
