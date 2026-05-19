const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// 2026-05-19 Phase 2 split: concatenate all 5 firestore modules
const dataLayer = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => fs.readFileSync(path.join(root, 'src/data/' + f), 'utf8'))
  .join('\n\n');
const failures = [];

function assert(name, condition, detail) {
  if (condition) {
    console.log(`[pass] ${name}`);
  } else {
    failures.push(`${name}: ${detail}`);
    console.error(`[fail] ${name}: ${detail}`);
  }
}

assert('Add room modal opener exists', index.includes('function openAddRoomModal()'), 'openAddRoomModal missing');
assert('Room modal save button calls UI form handler', index.includes('onclick="saveRoomForm()"'), 'modal save should call saveRoomForm');
assert('UI does not shadow data-layer saveRoom', !index.includes('async function saveRoom()'), 'index.html must not define async function saveRoom');
assert('UI form handler exists', index.includes('async function saveRoomForm()'), 'saveRoomForm missing');
assert('UI form handler calls data-layer namespace', index.includes('window.RetailData.saveRoom(room)'), 'saveRoomForm should call window.RetailData.saveRoom');
assert('Data layer exposes stable RetailData namespace', dataLayer.includes('window.RetailData = Object.freeze'), 'RetailData namespace missing');
assert('RetailData includes saveRoom alias', dataLayer.includes('saveRoom,') && dataLayer.includes('deleteRoom,'), 'RetailData should expose compatibility aliases');

if (failures.length) {
  console.error(`\nAdd room regression checks failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

console.log('\nAdd room regression checks passed.');
