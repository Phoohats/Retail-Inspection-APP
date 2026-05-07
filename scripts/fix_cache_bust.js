'use strict';
// fix_cache_bust.js — align all HTML cache-bust versions to v=20260508-photo-print-fix
// Run: node scripts/fix_cache_bust.js

const fs   = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

const NEW_VER = 'v=20260508-photo-print-fix';
const OLD_VERS = [
  'v=20260505-sign-commit',
  'v=20260507-sessionB'
];

const FILES = ['index.html', 'inspect.html', 'dashboard.html', 'defects.html', 'manager.html'];

FILES.forEach(fname => {
  const fpath = path.join(root, fname);
  if (!fs.existsSync(fpath)) { console.warn('SKIP (not found):', fname); return; }
  let src = fs.readFileSync(fpath, 'utf8');
  let changed = 0;
  OLD_VERS.forEach(old => {
    while (src.includes(old)) {
      src = src.replace(old, NEW_VER);
      changed++;
    }
  });
  if (changed) {
    fs.writeFileSync(fpath, src, 'utf8');
    console.log(`OK  ${fname}: ${changed} replacement(s)`);
  } else {
    console.log(`--  ${fname}: already up to date`);
  }
});
console.log('\nCache-bust alignment complete. New tag:', NEW_VER);
