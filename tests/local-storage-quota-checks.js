'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function createQuotaLocalStorage(limitBytes) {
  const store = new Map();
  function totalBytesWith(key, value) {
    let total = 0;
    const next = String(value);
    for (const [k, v] of store.entries()) {
      total += Buffer.byteLength(String(k), 'utf8');
      total += Buffer.byteLength(k === key ? next : String(v), 'utf8');
    }
    if (!store.has(key)) {
      total += Buffer.byteLength(String(key), 'utf8') + Buffer.byteLength(next, 'utf8');
    }
    return total;
  }
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (totalBytesWith(key, value) > limitBytes) {
        const err = new Error('quota exceeded');
        err.name = 'QuotaExceededError';
        err.code = 22;
        throw err;
      }
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    }
  };
}

function loadFirestore(limitBytes = 64 * 1024) {
  const toasts = [];
  const context = {
    console: { log() {}, warn() {}, error() {} },
    window: {
      showToast(message, type) {
        toasts.push({ message, type });
      }
    },
    localStorage: createQuotaLocalStorage(limitBytes),
    USE_FIREBASE: false,
    db: null,
    auth: null,
    firebase: null,
    setTimeout,
    clearTimeout,
    Date,
    Blob
  };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(path.join(root, 'src/data/firestore.js'), 'utf8'),
    context,
    { filename: 'src/data/firestore.js' }
  );
  return { context, toasts };
}

{
  const { context } = loadFirestore();
  context.enqueuePendingWrite({
    type: 'inspection_draft',
    inspectionId: 'insp_a',
    draftRevision: 1,
    data: { items: [{ id: 'i1', note: 'old' }] }
  });
  context.enqueuePendingWrite({
    type: 'photo_retry',
    inspectionId: 'insp_a',
    itemId: 'i1',
    photoId: 'photo_keep',
    data: { evidence: true }
  });
  context.enqueuePendingWrite({
    type: 'inspection_draft',
    inspectionId: 'insp_a',
    draftRevision: 2,
    data: { items: [{ id: 'i1', note: 'new' }] }
  });

  const queue = JSON.parse(context.localStorage.getItem('inspect_pending_queue'));
  assert.strictEqual(queue.length, 2, 'queue keeps one draft snapshot plus photo retry');
  assert.strictEqual(queue[0].type, 'inspection_draft', 'latest draft is synced before dependent photo_retry');
  assert.strictEqual(queue[1].type, 'photo_retry', 'photo_retry remains after the latest draft');
  assert.ok(queue.some(op => op.type === 'photo_retry' && op.photoId === 'photo_keep'), 'photo_retry evidence stays queued');
  const draft = queue.find(op => op.type === 'inspection_draft');
  assert.strictEqual(draft.draftRevision, 2, 'latest inspection_draft wins');
  assert.strictEqual(draft.data.items[0].note, 'new', 'latest draft payload is preserved');
}

{
  const { context, toasts } = loadFirestore(1450);
  context.localStorage.setItem('inspect_inspections_v31', JSON.stringify({ old: { id: 'old', workflowStatus: 'signed', isFinal: true } }));
  context.localStorage.setItem('inspect_data_v1', JSON.stringify({ legacy: 'x'.repeat(1200) }));

  const ok = context._localSet('inspect_inspections_v31', {
    current: {
      id: 'current',
      workflowStatus: 'draft',
      updatedAt: '2026-06-02T00:00:00.000Z',
      items: [{ id: 'i1', note: 'x'.repeat(200) }]
    }
  });

  assert.strictEqual(ok, true, 'quota cleanup removes legacy cache and retries successfully');
  assert.strictEqual(context.localStorage.getItem('inspect_data_v1'), null, 'legacy inspection cache removed after modern cache exists');
  assert.strictEqual(toasts.length, 0, 'successful cleanup does not show scary red quota toast');
}

{
  const { context, toasts } = loadFirestore(1450);
  context.localStorage.setItem('inspect_data_v1', JSON.stringify({ legacy: 'x'.repeat(1200) }));

  const ok = context._localSet('inspect_inspections_v31', {
    firstModern: {
      id: 'firstModern',
      workflowStatus: 'draft',
      updatedAt: '2026-06-02T00:00:00.000Z',
      items: [{ id: 'i1', note: 'x'.repeat(200) }]
    }
  });

  assert.strictEqual(ok, true, 'quota cleanup removes legacy cache even on first modern cache write');
  assert.strictEqual(context.localStorage.getItem('inspect_data_v1'), null, 'legacy inspection cache removed when target is modern cache');
  assert.strictEqual(toasts.length, 0, 'first modern cache cleanup does not show quota toast');
}

{
  const { context, toasts } = loadFirestore(500);
  const ok = context._localSet('inspect_inspections_v31', {
    current: {
      id: 'current',
      workflowStatus: 'draft',
      items: [{ id: 'i1', note: 'x'.repeat(2000) }]
    }
  });

  assert.strictEqual(ok, false, 'unrecoverable quota still reports failed local cache write');
  assert.strictEqual(toasts.length, 1, 'unrecoverable quota shows one toast');
  assert.ok(/พื้นที่จัดเก็บในเครื่อง/.test(toasts[0].message), 'toast explains local device cache needs attention');
  assert.notStrictEqual(toasts[0].type, 'error', 'quota toast is advisory, not a red Firebase-like error');
  assert.strictEqual(context.window.__lastLocalStorageError.code, 'localStorage/quota', 'diagnostic records quota code');
}

{
  const { context, toasts } = loadFirestore(2200);
  const hugePreview = 'data:image/jpeg;base64,' + 'x'.repeat(4000);
  const ok = context._localSet('inspect_inspections_v31', {
    current: {
      id: 'current',
      workflowStatus: 'draft',
      updatedAt: '2026-06-02T00:00:00.000Z',
      items: [{ id: 'i1', photos: [{ id: 'p1', dataUrl: hugePreview, downloadUrl: 'https://example.test/p1.jpg' }] }]
    }
  });

  assert.strictEqual(ok, true, 'local inspection cache prunes large transient previews before giving up');
  assert.strictEqual(toasts.length, 0, 'cache pruning avoids a visible quota warning');
  const saved = JSON.parse(context.localStorage.getItem('inspect_inspections_v31'));
  assert.strictEqual(saved.current.items[0].photos[0].dataUrl, '', 'large local-only dataUrl is stripped from cache');
  assert.strictEqual(saved.current.items[0].photos[0].downloadUrl, 'https://example.test/p1.jpg', 'cloud photo URL remains intact');
}

console.log('local-storage quota checks passed.');
