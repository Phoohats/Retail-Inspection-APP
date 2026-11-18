// U1 2026-11-15 — inspector phone UX on inspect.html. Functional checks run
// the real browser functions in a vm sandbox; a few CSS checks are regex.
// Each check is written to FAIL on the code before U1.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const inspect = fs.readFileSync(path.join(root, 'inspect.html'), 'utf8');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[pass] ' + name); }
  else { fails.push(name + (detail ? ': ' + detail : '')); console.error('[fail] ' + name + (detail ? ': ' + detail : '')); }
}

function extractFn(src, name) {
  const start = src.search(new RegExp('(async\\s+)?function\\s+' + name + '\\s*\\('));
  if (start < 0) throw new Error('function not found: ' + name);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

const FNS = ['setResult', 'clearResult', 'setSeverity', '_itemNeedsDetail', 'toggleItemDetail',
  'renderItem', 'renderItemDetail', 'renderPhotoGrid', 'updateStickyPrimary', 'onStickyPrimary',
  '_pendingItems', 'goToNextPending', '_nextCategory', 'openLightbox', 'deleteLightboxPhoto',
  'closeLightbox', '_updateMetaSummary', '_filterLabelTh', '_clearForcePass', '_keepItemInView', '_failItemsWithoutPhoto',
  '_safeId', '_guardItemIds', '_isItemLeft', '_goToItem', '_itemNameHtml'];

// Tiny DOM stand-in: elements by id, with the few members the code touches.
function makeEl(id) {
  return {
    id, value: '', textContent: '', disabled: false, open: true, style: {}, dataset: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { on ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    _attrs: {}, setAttribute(k, v) { this._attrs[k] = v; }, getAttribute(k) { return this._attrs[k]; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    scrollIntoView(o) { this._scrolled = true; this._scrollOpts = o; }, focus() {}, click() { this._clicked = true; },
    get offsetWidth() { return 1; }
  };
}

function makeCtx(items, opts) {
  opts = opts || {};
  const els = {};
  const log = [];
  const ctx = {
    console, setTimeout: (f) => f(), Set, Array, String, Number, Math, JSON, Object,
    log, els,
    inspection: { id: 'insp1', workflowStatus: opts.status || 'draft', items },
    activeCatId: opts.activeCatId || 'c1',
    _checklistFilter: 'all', _checklistQuery: '',
    CHECKLIST_TEMPLATE: [{ id: 'c1', name: 'ประตู' }, { id: 'c2', name: 'ระบบไฟฟ้า' }, { id: 'c3', name: 'ห้องน้ำ' }],
    MAX_PHOTOS_ITEM: 6,
    document: {
      getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
      querySelector() { return null; }, querySelectorAll() { return []; }
    },
    findItem: (id) => items.find(i => i.id === id),
    _isInspectionEditable: () => opts.editable !== false,
    _isInspectionFinal: () => false,
    isLocked: () => false,
    _refuseEditWithToast: () => log.push('refused'),
    _syncOpenNotesFromDOM: () => log.push('sync'),
    renderChecklist: () => log.push('render'),
    buildCategoryTabs: () => log.push('tabs'),
    updateProgress: () => log.push('progress'),
    autoSaveDraft: () => log.push('save'),
    switchCat: (c) => { log.push('switch:' + c); ctx.activeCatId = c; },
    setChecklistFilter: (f) => { log.push('filter:' + f); ctx._checklistFilter = f; },
    clearChecklistSearch: () => { log.push('clearSearch'); ctx._checklistQuery = ''; },
    showToast: (m) => log.push('toast:' + m),
    printOrShare: () => log.push('print'), openSignOff: () => log.push('sign'),
    submitCurrentInspection: () => log.push('submit'), saveDraft: () => log.push('manualSave'),
    removeItemPhoto: (a, b) => log.push('rmItem:' + a + ':' + b),
    removeInstancePhoto: (a, b, c) => log.push('rmInst:' + a + ':' + b + ':' + c),
    escapeHtml: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
    categoryName: () => 'x', renderItemPinRow: () => '<!--pin-->', renderDefectPoints: () => '<!--points-->',
    photoSrc: (p) => p.url || ''
  };
  ctx._openItemDetails = new Set();
  ctx._currentItemId = null;
  ctx._SAFE_ID = /^[A-Za-z0-9_.-]{1,120}$/;
  { const w = {}; vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src/ui/safe-html.js'), 'utf8'), vm.createContext({ window: w })); ctx.jsArg = w.jsArg; ctx.escHtml = w.escHtml; }
  ctx._lightboxDel = null;
  vm.createContext(ctx);
  vm.runInContext(FNS.map(n => extractFn(inspect, n)).join('\n'), ctx);
  return ctx;
}

// 1. Re-tap no longer clears; explicit clear does.
{
  const items = [{ id: 'a', category: 'c1', result: 'pass', status: 'pass' }];
  const ctx = makeCtx(items);
  vm.runInContext("setResult('a','pass')", ctx);
  ok('tapping the picked button again keeps the result', items[0].result === 'pass' && !ctx.log.includes('save'), JSON.stringify(items[0]) + ' ' + ctx.log);
  vm.runInContext("setResult('a','fail')", ctx);
  ok('changing the result syncs open notes BEFORE re-rendering', ctx.log.indexOf('sync') > -1 && ctx.log.indexOf('sync') < ctx.log.indexOf('render'), ctx.log.join(','));
  ok('fail keeps severity unchosen', items[0].result === 'fail' && items[0].severity === null);
  items[0].severity = 'major';
  vm.runInContext("clearResult('a')", ctx);
  ok('ล้างผล resets to pending and drops severity', items[0].result === 'pending' && items[0].status === 'pending' && items[0].severity === null);
}

// 2. Details only when needed.
{
  const items = [
    { id: 'p', category: 'c1', result: 'pending' },
    { id: 'f', category: 'c1', result: 'fail' },
    { id: 'n', category: 'c1', result: 'pass', note: 'รอยขีด' },
    { id: 'ph', category: 'c1', result: 'na', photos: [{ url: 'u' }] },
    { id: 'o', category: 'c1', result: 'pass' }
  ];
  const ctx = makeCtx(items);
  ctx._openItemDetails.add('o');
  const need = id => vm.runInContext("_itemNeedsDetail(findItem('" + id + "'))", ctx);
  ok('pending item with nothing typed stays folded', need('p') === false);
  ok('fail / note / photo / opened items show details', need('f') && need('n') && need('ph') && need('o'));

  const pendingHtml = vm.runInContext("renderItem(findItem('p'))", ctx);
  ok('folded item has no note box, only a small "＋ โน้ต / รูป" link',
    !/<textarea/.test(pendingHtml) && /class="item-more"/.test(pendingHtml) && /＋ โน้ต \/ รูป/.test(pendingHtml), pendingHtml.slice(0, 300));
  ok('status buttons are Thai: ผ่าน / ไม่ผ่าน / ไม่มีจุดนี้ (not the ambiguous "ไม่มี")',
    />ผ่าน<\/button>/.test(pendingHtml) && />ไม่ผ่าน<\/button>/.test(pendingHtml) && />ไม่มีจุดนี้<\/button>/.test(pendingHtml) && !/✓ Pass|✗ Fail/.test(pendingHtml));

  const failHtml = vm.runInContext("renderItem(findItem('f'))", ctx);
  ok('fail item: 3 severity chips, none picked, group flagged',
    (failHtml.match(/class="sev-chip[ "]/g) || []).length === 3 && !/sev-chip on/.test(failHtml) && /sev-chips sev-missing/.test(failHtml) && !/<select[^>]*data-sev-item/.test(failHtml));
  ok('fail item: one big camera button straight to the camera input',
    /class="btn-cam-big"(?: aria-label="ถ่ายรูป")? onclick="document\.getElementById\('cam-f'\)\.click\(\)"/.test(failHtml) && /cam-f" accept="image\/\*" capture="environment"/.test(failHtml));
  ok('fail item: no "+ รูป" tile duplicating the camera button', !/class="photo-add"/.test(failHtml));
  ok('no red "x" delete on thumbnails', !/photo-remove/.test(vm.runInContext("renderItem(findItem('ph'))", ctx)));
}

// 3. Severity chip pick updates the chips in place.
{
  const items = [{ id: 'f', category: 'c1', result: 'fail', severity: null }];
  const ctx = makeCtx(items);
  const chips = ['minor', 'major', 'critical'].map(v => { const e = makeEl('chip-' + v); e._attrs['data-sev'] = v; return e; });
  const box = makeEl('box'); box.classList.add('sev-missing'); box.querySelectorAll = () => chips;
  ctx.document.querySelector = (sel) => (sel === '[data-sev-item="f"]' ? box : null);
  vm.runInContext("setSeverity('f','critical')", ctx);
  ok('severity chip: model set, flag cleared, only the picked chip is on',
    items[0].severity === 'critical' && !box.classList.contains('sev-missing')
      && chips[2].classList.contains('on') && !chips[0].classList.contains('on') && chips[2]._attrs['aria-checked'] === 'true');
}

// 4. Bottom button says what is left and goes there.
{
  const items = [
    { id: 'a', category: 'c1', result: 'pass' }, { id: 'b', category: 'c1', result: 'pending' },
    { id: 'c', category: 'c2', result: 'pending' }, { id: 'd', category: 'c3', result: 'pending' }
  ];
  const ctx = makeCtx(items, { activeCatId: 'c2' });
  vm.runInContext('updateStickyPrimary()', ctx);
  const btn = ctx.els.stickyPrimaryBtn;
  ok('draft with 3 left: bottom button reads "ข้อถัดไป → (เหลือ 3)"', btn.textContent === 'ข้อถัดไป → (เหลือ 3)' && btn.dataset.action === 'next', btn.textContent + ' / ' + btn.dataset.action);
  vm.runInContext('onStickyPrimary()', ctx);
  ok('tapping it jumps to the next unchecked item, starting with the tab on screen',
    ctx.els['item-c'] && ctx.els['item-c']._scrolled === true && !ctx.log.some(l => l.indexOf('switch:') === 0), ctx.log.join(','));
  items[2].result = 'pass';
  ctx.log.length = 0;
  vm.runInContext('goToNextPending()', ctx);
  ok('then it moves on to the next category that still has work', ctx.log.includes('switch:c3') && ctx.els['item-d']._scrolled === true, ctx.log.join(','));
  ctx._checklistFilter = 'pass'; ctx._checklistQuery = 'ห้อง';
  ctx.log.length = 0;
  vm.runInContext('goToNextPending()', ctx);
  ok('a result filter or search that would hide the target is reset', ctx.log.includes('filter:all') && ctx.log.includes('clearSearch'), ctx.log.join(','));
  items.forEach(i => { i.result = 'pass'; });
  vm.runInContext('updateStickyPrimary()', ctx);
  ok('all checked: bottom button becomes sign-off', btn.dataset.action === 'commit' && /เซ็นรายงาน/.test(btn.textContent), btn.textContent);
}

// 5. Next category helper.
{
  const ctx = makeCtx([]);
  ok('next category after c1 is c2; none after the last',
    vm.runInContext("_nextCategory('c1').id", ctx) === 'c2' && vm.runInContext("_nextCategory('c3')", ctx) === null);
  ok('renderChecklist adds a "หมวดถัดไป" button and Thai counts',
    /class="next-cat" onclick="switchCat\(\$\{jsArg\(nextCat\.id\)\}\)">หมวดถัดไป:/.test(inspect) && /\$\{doneInCat\}\/\$\{allItems\.length\} ข้อ/.test(inspect));
}

// 6. Photo delete lives in the full-size view.
{
  const items = [{ id: 'a', category: 'c1', result: 'fail',
    photos: [{ url: 'u1', photoId: 'p1' }, { url: 'u1b', photoId: 'p2' }],
    instances: [{ id: 'i9', photos: [{ photoId: 'q1' }, { photoId: 'q2' }, { photoId: 'q3' }] }] }];
  const ctx = makeCtx(items);
  vm.runInContext("openLightbox('u1', {itemId:'a', idx:0, photoId:'p1'})", ctx);
  ok('full-size view shows "ลบรูปนี้" when editable', ctx.els.lightboxDelBtn.style.display === '');
  vm.runInContext('deleteLightboxPhoto()', ctx);
  ok('deleting there calls the undoable removeItemPhoto', ctx.log.includes('rmItem:a:0'));
  vm.runInContext("openLightbox('u2', {itemId:'a', instId:'i9', idx:2, photoId:'q3'})", ctx);
  vm.runInContext('deleteLightboxPhoto()', ctx);
  ok('extra-point photos delete through removeInstancePhoto', ctx.log.includes('rmInst:a:i9:2'));
  // Review fix — the photo list changed while the viewer was open.
  vm.runInContext("openLightbox('u1b', {itemId:'a', idx:1, photoId:'p2'})", ctx);
  items[0].photos.unshift({ url: 'new', photoId: 'p0' });   // background sync added one in front
  ctx.log.length = 0;
  vm.runInContext('deleteLightboxPhoto()', ctx);
  ok('delete finds the photo by id after a reorder (index 2, not the stale 1)', ctx.log.includes('rmItem:a:2'), ctx.log.join(','));
  vm.runInContext("openLightbox('gone', {itemId:'a', idx:0, photoId:'zzz'})", ctx);
  ctx.log.length = 0;
  vm.runInContext('deleteLightboxPhoto()', ctx);
  ok('a photo that disappeared is not deleted by position', !ctx.log.some(l => l.indexOf('rmItem') === 0) && ctx.log.some(l => l.indexOf('toast:') === 0), ctx.log.join(','));
  const ro = makeCtx(items, { editable: false });
  vm.runInContext("openLightbox('u1', {itemId:'a', idx:0})", ro);
  ok('signed (read-only) report: no delete in the viewer', ro.els.lightboxDelBtn.style.display === 'none');
}

// 7. Info card summary uses a Buddhist-era date.
{
  const ctx = makeCtx([]);
  ctx.document.getElementById('metaInspector').value = 'ภู';
  ctx.document.getElementById('metaDate').value = '2026-11-15';
  vm.runInContext('_updateMetaSummary()', ctx);
  ok('folded info card reads "ภู · 15/11/2569"', ctx.els.metaSummary.textContent === 'ภู · 15/11/2569', ctx.els.metaSummary.textContent);
  ok('info card is a <details> that folds once the inspector is known',
    /<details class="card meta-card" id="metaCard"/.test(inspect) && /card\.open = !String\(inspection\.inspectedBy/.test(inspect));
}

// 7b. Review fixes.
{
  const items = [{ id: 'f', category: 'c1', result: 'pass', status: 'pass', forcedPass: true, forcePassReason: 'x', forcePassBy: 'y' }];
  const ctx = makeCtx(items);
  vm.runInContext("setResult('f','fail')", ctx);
  ok('leaving "pass" drops the Force Pass markers', items[0].forcedPass === false && !('forcePassReason' in items[0]) && !('forcePassBy' in items[0]));
  items[0].forcedPass = true; items[0].forcePassReason = 'x';
  vm.runInContext("clearResult('f')", ctx);
  ok('ล้างผล drops the Force Pass markers too', items[0].forcedPass === false && !('forcePassReason' in items[0]));
  const ctx2 = makeCtx([{ id: 'z', category: 'gone', result: 'pending' }]);
  ctx2.document.getElementById = (id) => (id.indexOf('item-') === 0 ? null : (ctx2.els[id] || (ctx2.els[id] = makeEl(id))));
  vm.runInContext('goToNextPending()', ctx2);
  ok('"next" never silently does nothing: a toast when the item cannot be shown', ctx2.log.some(l => l.indexOf('toast:') === 0), ctx2.log.join(','));
  ok('filtered view lists a custom item only once (not again in the custom section)',
    /return i\.isCustom && !CHECKLIST_TEMPLATE\.some\(function \(c\) \{ return c\.id === i\.category; \}\);/.test(inspect));
  ok('search/filter bar is never sticky (any width)', /^\.checklist-toolbar \{ position: static !important; \}/m.test(inspect));
  ok('info card folds only on the first fill', /if \(card && !card\.dataset\.folded\)/.test(inspect));
  ok('severity gates reset filter + search before jumping',
    (inspect.match(/if \(_checklistFilter !== 'all'\) setChecklistFilter\('all'\);\s*\n\s*if \(_checklistQuery\) clearChecklistSearch\(\);\s*\n\s*if \(first\.category/g) || []).length === 2);
  ok('a failed item is kept in view after the re-render', /if \(next === 'fail'\) _keepItemInView\(itemId\);/.test(inspect));
  ok('fail items never get the extra "+ รูป" tile, whoever redraws the grid',
    /const isFail = \(item\.result \|\| item\.status\) === 'fail';\s*\n\s*const canAdd = !locked && !isFail/.test(inspect));
}

// 7c. Persona panel round 2.
{
  const items = [
    { id: 'a', category: 'c1', result: 'pass' },
    { id: 'b', category: 'c1', result: 'fail', severity: null },
    { id: 'c', category: 'c2', result: 'fail', severity: 'major' }
  ];
  const ctx = makeCtx(items);
  ok('a fail with no severity still counts as work left', vm.runInContext('_pendingItems().map(i => i.id).join()', ctx) === 'b');
  vm.runInContext('updateStickyPrimary()', ctx);
  ok('…so the bottom button does not offer sign-off yet', ctx.els.stickyPrimaryBtn.dataset.action === 'next' && /เหลือ 1/.test(ctx.els.stickyPrimaryBtn.textContent), ctx.els.stickyPrimaryBtn.textContent);
  ok('end-of-category bar says what is left here before offering the next category',
    /↑ ไปข้อที่ยังไม่ตรวจในหมวดนี้ \(เหลือ \$\{leftInCat\}\)/.test(inspect) && /leftInCat > 0/.test(inspect));
  ok('U1.3: zero chips hidden, search folded behind "🔍 ค้นหา" on phones, header menu says "เมนู"',
    /chip\.hidden = k !== 'all' && _checklistFilter !== k\s+&& \(counts\[k\] === 0 \|\| \(k === 'pending' && counts\.pending === counts\.all\)\);/.test(inspect)
      && /\.checklist-toolbar:not\(\.search-open\) \.checklist-search-wrap\{display:none !important\}/.test(inspect)
      && /function toggleChecklistSearch\(\)/.test(inspect)
      && /onclick="toggleHeaderOverflow\(\)">⋯<span class="btn-lbl-always"> เมนู<\/span>/.test(inspect));
  ok('severity ring is amber until a blocked sign-off turns it red',
    /\.sev-chips\.sev-missing\{outline:2px solid #E0A100/.test(inspect) && /\.sev-chips\.sev-missing\.sev-alert\{outline-color:#C62828\}/.test(inspect)
      && (inspect.match(/classList\.add\('sev-alert'\)/g) || []).length === 2);
}

// 7d. PDF: defects worst-first with a summary table (runs the real builder).
{
  const src = fs.readFileSync(path.join(root, 'src/print/pdfDocDef.js'), 'utf8');
  const win = {};
  const pctx = { window: win, globalThis: win, self: win, console, Map, Set, Date, Math, JSON, Object, Array, String, Number };
  pctx.root = win;
  vm.createContext(pctx);
  vm.runInContext(src.replace(/\}\)\((typeof window !== 'undefined' \? window : [^)]*|this|globalThis|typeof globalThis[^)]*)\);?\s*$/, '})(globalThis);'), pctx);
  const D = pctx.PdfDocDef || win.PdfDocDef;
  if (!D) { ok('PDF builder loads in a sandbox', false, 'PdfDocDef not exported'); }
  else {
    const insp = { id: 'T', items: [
      { id: 'm', category: 'ประตู', name: 'ลูกบิด', result: 'fail', severity: 'minor', photos: [] },
      { id: 'p', category: 'ประตู', name: 'บานพับ', result: 'pass', photos: [] },
      { id: 'c', category: 'ห้องน้ำ', name: 'ท่อน้ำทิ้ง', result: 'fail', severity: 'critical', photos: [{ downloadUrl: 'https://x/1.jpg' }] }
    ] };
    const doc = D.buildDocDefinition(insp, { unitNumber: '1' }, new Map([['https://x/1.jpg', 'data:image/jpeg;base64,AA==']]), {});
    const str = JSON.stringify(doc);
    const iCrit = str.indexOf('ท่อน้ำทิ้ง'), iMinor = str.indexOf('ลูกบิด');
    ok('PDF: the critical defect is D1 and comes before the minor one', iCrit > -1 && iMinor > -1 && iCrit < iMinor && /"text":"D1"/.test(str));
    ok('PDF: a one-glance defect summary table heads the section', str.indexOf('"text":"ความรุนแรง"') > -1 && str.indexOf('เรียงจากร้ายแรงที่สุด') > -1);
    ok('PDF: critical tag is solid red with white text', /"text":"ไม่ผ่าน · ร้ายแรง"[^}]*"color":"#FFFFFF","fillColor":"#B42318"/.test(str));
    ok('PDF: the summary line splits fails by severity', str.indexOf('ไม่ผ่าน 2 (ร้ายแรง 1 · เล็กน้อย 1)') > -1);
  }
}

// 7e. Owner 2026-11-15 — photo of a failed spot: remind, never force.
{
  const items = [
    { id: 'n', category: 'c1', result: 'fail', severity: 'minor', photos: [] },
    { id: 'y', category: 'c1', result: 'fail', severity: 'minor', photos: [{ url: 'u', photoId: 'p' }] }
  ];
  const ctx = makeCtx(items);
  ok('fail without a photo shows the soft photo reminder', /class="photo-hint"/.test(vm.runInContext("renderItem(findItem('n'))", ctx)));
  ok('fail with a photo shows no reminder', !/class="photo-hint"/.test(vm.runInContext("renderItem(findItem('y'))", ctx)));
  ok('sign-off only warns about missing photos (no return / no block)',
    vm.runInContext('_failItemsWithoutPhoto().map(i => i.id).join()', ctx) === 'n'
      && /const noPhoto = _failItemsWithoutPhoto\(\);\s*if \(noPhoto\.length\) \{\s*showToast\('แจ้งเตือน: [\s\S]{0,120}\(เซ็นต่อได้\)', 'default'\);\s*\}/.test(inspect));
}

// 8. CSS / markup.
ok('sticky works: no overflow-x on html, body keeps hidden (U1.2: works without overflow clip, iOS < 16 too)', /html \{ overflow-x: visible; \}\s*body \{ overflow-x: hidden; \}/.test(inspect));
ok('phone: header not sticky, category tabs stick at the top',
  /@media \(max-width: 640px\) \{\s*\.app-header\{position:static !important/.test(inspect) && /\.tabs\{top:0 !important;position:sticky/.test(inspect));
ok('picked result is a solid colour (beats the pale theme override)',
  /\.item-actions \.status-btn\.active-pass\{background:#16a34a !important;color:#fff !important/.test(inspect)
    && /\.item-actions \.status-btn\.active-fail\{background:#dc2626 !important/.test(inspect));
ok('inputs are 16 px (no iPhone zoom)', /\.form-input,\.form-select,\.form-textarea,\.checklist-search-input\{font-size:16px !important\}/.test(inspect));
ok('one Save: the bottom button no longer says Save in draft', !/label = '💾 Save'; handler = 'save';/.test(inspect));
ok('severity gates find the chip group (not a <select>)', !/select\[data-sev-item/.test(inspect));
ok('page title shows the room in Thai', /textContent = `ห้อง \$\{currentUnit\.unitNumber\}`/.test(inspect));
ok('picking a severity refreshes the "เหลือ N" count', /function setSeverity\([\s\S]*?updateProgress\(\)[\s\S]*?autoSaveDraft\(\);\s*\}/.test(inspect));

// 9. U1.1 2026-11-15 — age-group panel: "pressed ข้อถัดไป, which item am I on?"
{
  const items = [
    { id: 'a', category: 'c1', result: 'pass' },
    { id: 'f', category: 'c1', result: 'fail', severity: 'major', photos: [{ url: 'u', photoId: 'p1' }] },
    { id: 'b', category: 'c1', result: 'pending' },
    { id: 'c', category: 'c1', result: 'pending' }
  ];
  const ctx = makeCtx(items);
  vm.runInContext('goToNextPending()', ctx);
  ok('ข้อถัดไป marks the item it lands on ("▶ ข้อนี้") and remembers it',
    ctx._currentItemId === 'b' && ctx.els['item-b'].classList.contains('is-current'));
  ok('ข้อถัดไป puts that item at the top (under the tabs), not mid-screen',
    !!ctx.els['item-b']._scrollOpts && ctx.els['item-b']._scrollOpts.block === 'start');
  ok('a redraw keeps the marker on that item only',
    /class="item [^"]*is-current"/.test(vm.runInContext("renderItem(findItem('b'))", ctx))
      && !/is-current/.test(vm.runInContext("renderItem(findItem('c'))", ctx)));
  ok('marker CSS + scroll offset under the sticky tabs exist',
    /\.item\.is-current \.item-name::before\{content:"▶ ข้อนี้"/.test(inspect) && /\.item\{scroll-margin-top:60px\}/.test(inspect));
  ok('a done failed item (severity + photo) offers "✓ ไปข้อถัดไป" in place',
    /class="btn-next-inline" onclick="goToNextPending\(&quot;f&quot;\)"/.test(vm.runInContext("renderPhotoGrid(findItem('f'))", ctx)));
  items[1].severity = null;
  ok('...but not before a severity is chosen', !/btn-next-inline/.test(vm.runInContext("renderPhotoGrid(findItem('f'))", ctx)));
  items[1].severity = 'minor'; items[1].photos = [];
  ok('...and not before a photo', !/btn-next-inline/.test(vm.runInContext("renderPhotoGrid(findItem('f'))", ctx)));
  ok('picking a severity redraws the photo grid (so the button can appear)',
    /function setSeverity\([\s\S]*?getElementById\('photos-' \+ itemId\)[\s\S]*?renderPhotoGrid\(item\)/.test(inspect));
  ok('one count: "ตรวจแล้ว N" uses the same pending rule as "เหลือ N"',
    /const done = total - _pendingItems\(\)\.length;/.test(inspect));
  ok('picked ผ่าน is dark enough (#15803d) and shows ✓, not colour alone',
    /\.item-actions \.status-btn\.active-pass\{background:#15803d !important\}/.test(inspect)
      && /\.status-btn\.sb-pass\[aria-pressed="true"\]::before\{content:"✓ "\}/.test(inspect));
}

// 10. U1.1 review (scrutinize) fixes.
{
  const items = [
    { id: 'p1', category: 'c1', result: 'pending' },
    { id: 'f1', category: 'c1', result: 'fail', severity: 'major', photos: [{ url: 'u', photoId: 'x' }] },
    { id: 'p2', category: 'c1', result: 'pending' },
    { id: 'p3', category: 'c2', result: 'pending' }
  ];
  const ctx = makeCtx(items);
  vm.runInContext("goToNextPending('f1')", ctx);
  ok('in-item "ไปข้อถัดไป" goes to the next unfinished item BELOW (p2), not back up to a skipped one (p1)',
    ctx._currentItemId === 'p2', String(ctx._currentItemId));
  items[2].result = 'pass';
  vm.runInContext("goToNextPending('f1')", ctx);
  ok('...then on into the next category (p3)', ctx._currentItemId === 'p3' && ctx.log.includes('switch:c2'), ctx.log.join(','));
  ok('in-item button passes its own item id', /onclick="goToNextPending\(\$\{jsArg\(item\.id\)\}\)">✓ ไปข้อถัดไป/.test(inspect));
  ok('fail without severity is "left" for every counter (one rule)',
    vm.runInContext("_isItemLeft({ result: 'fail' }) && !_isItemLeft({ result: 'fail', severity: 'minor' }) && _isItemLeft({ result: 'pending' }) && !_isItemLeft({ result: 'na' })", ctx));
  ok('category tabs count with the same rule', /const done = items\.filter\(i => !_isItemLeft\(i\)\)\.length;/.test(inspect)
    && /const customDone = customItems\.filter\(i => !_isItemLeft\(i\)\)\.length;/.test(inspect));
  ok('picking a severity rebuilds the tabs', /function setSeverity\([\s\S]*?buildCategoryTabs\(\)[\s\S]*?autoSaveDraft\(\);\s*\}/.test(inspect));
  ok('tab red/green/amber cues are not overridden by the grey text rule',
    /\.tab:not\(\.active\):not\(\.tab-fail\):not\(\.tab-done\):not\(\.tab-partial\)\{color:#475569 !important\}/.test(inspect));
  ok('the marker keeps a failed item red (no pale background on .fail)', /\.item\.is-current:not\(\.fail\)\{background:#fffbeb !important\}/.test(inspect));
  ok('overall badge: Thai label for every result, "not finished" while a fail lacks severity',
    /conditional_pass: 'ผ่านมีเงื่อนไข' \}\)\[shownResult\]/.test(inspect) && /const shownResult = \(result !== 'fail' && _failItemsMissingSeverity\(\)\.length\) \? 'pending' : result;/.test(inspect));
}

// 11. No stuck hover on phones: every :hover in the app CSS sits inside @media (hover:hover).
{
  const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '');
  const files = ['assets/css/anvinest-theme.css', 'assets/css/base.css', 'assets/css/components.css', 'assets/css/pichang-theme.css'];
  const pages = ['inspect.html', 'index.html', 'dashboard.html', 'defects.html', 'manager.html'];
  const bad = [];
  const scan = (name, css) => {
    // walk rules; a rule whose selector has :hover must be inside an @media (hover:hover) block
    let depth = 0, stack = [], start = 0;
    for (let i = 0; i < css.length; i++) {
      const ch = css[i];
      if (ch === '{') { stack.push(css.slice(start, i).trim()); start = i + 1; depth++; }
      else if (ch === '}') { stack.pop(); depth--; start = i + 1; }
      else if (ch === ';' && depth === 0) start = i + 1;
      if (ch === '{') {
        const sel = stack[stack.length - 1];
        if (/:hover/.test(sel) && !/^@media/.test(sel) && !stack.slice(0, -1).some(p => /^@media \(hover:hover\)/.test(p))) bad.push(name + ': ' + sel.slice(0, 60));
      }
    }
  };
  files.forEach(f => scan(f, strip(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))));
  pages.forEach(f => {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    (src.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).forEach(b => scan(f, strip(b.replace(/<\/?style[^>]*>/g, ''))));
  });
  ok('every :hover rule in the app is inside @media (hover:hover) (touch screens never keep it)', bad.length === 0, bad.join(' | '));
}

console.log(`\n=== u1-20261115: ${pass} passed, ${fails.length} failed ===`);
if (fails.length) process.exit(1);
