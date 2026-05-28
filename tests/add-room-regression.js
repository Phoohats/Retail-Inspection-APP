const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// 2026-05-28 — Add Room modal handlers extracted to src/ui/room-modal.js.
// Concatenate index.html + room-modal.js so existing string-presence checks
// still verify the same invariant regardless of which file the code lives in.
// Mirrors the multi-file pattern from commit a644e74 (legacyBrowserPrint split).
const roomModal = fs.readFileSync(path.join(root, 'src/ui/room-modal.js'), 'utf8');
const ui = indexHtml + '\n' + roomModal;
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

// Existence checks: search across index.html + src/ui/room-modal.js.
assert('Add room modal opener exists', ui.includes('function openAddRoomModal()'), 'openAddRoomModal missing');
// onclick attribute MUST stay in index.html (HTML, not JS).
assert('Room modal save button calls UI form handler', indexHtml.includes('onclick="saveRoomForm()"'), 'modal save should call saveRoomForm');
// Shadow guard: UI must not define async function saveRoom (would shadow data layer).
assert('UI does not shadow data-layer saveRoom', !ui.includes('async function saveRoom()'), 'index.html / room-modal.js must not define async function saveRoom');
assert('UI form handler exists', ui.includes('async function saveRoomForm()'), 'saveRoomForm missing');
assert('UI form handler calls data-layer namespace', ui.includes('window.RetailData.saveRoom(room)'), 'saveRoomForm should call window.RetailData.saveRoom');
assert('index.html loads the room-modal script', /<script src="src\/ui\/room-modal\.js/.test(indexHtml), 'index.html must include <script src="src/ui/room-modal.js"> to wire the extracted handlers');
assert('Data layer exposes stable RetailData namespace', dataLayer.includes('window.RetailData = Object.freeze'), 'RetailData namespace missing');
assert('RetailData includes saveRoom alias', dataLayer.includes('saveRoom,') && dataLayer.includes('deleteRoom,'), 'RetailData should expose compatibility aliases');

if (failures.length) {
  console.error(`\nAdd room regression checks failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

console.log('\nAdd room regression checks passed.');
