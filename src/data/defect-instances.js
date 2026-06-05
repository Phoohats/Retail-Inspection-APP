// ============================================================
//  Defect Instances — Phase 1 of the defect-report feature set
//  (2026-05-31). Model B: each instance (1.1, 1.2 … 1.n) is a
//  FULL sub-defect sharing a group (inspId + itemId + round),
//  reusing the existing 7-state lifecycle + audit + carry-forward.
//
//  Pure, dependency-free helpers (no DOM, no Firebase) so they are
//  unit-testable in node and reusable by inspect.html + the PDF.
//  The UI layer owns the 6-second undo toast; this module only
//  models soft-delete via `deletedAt` (kept for audit — aligns with
//  the "No hard-delete of legal inspection records" invariant).
//
//  Key invariants:
//   • Deterministic IDs (defect_<insp>_<itemId>_<seq>_r<round>) so a
//     save retry never duplicates a record.
//     (failure: "Random IDs on retry create duplicate records")
//   • Display number (N.1, N.2 …) is DERIVED at render from visible
//     order — never stored — so add/remove auto-renumbers cleanly.
//   • nextSeq counts ALL instances incl. soft-deleted, so a re-add
//     after delete gets a fresh seq/id and can't collide with the
//     hidden one.
// ============================================================

// Sanitise an id fragment the same way firestore-defects.js does
// (keep it filesystem/Firestore-doc-id safe).
function _diClean(s) {
  return String(s == null ? '' : s).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'x';
}

// Logical group key — all instances of one finding in one round.
function instanceGroupKey(inspId, itemId, round) {
  return _diClean(inspId) + '::' + _diClean(itemId) + '::r' + (round || 1);
}

// Deterministic per-instance document id.
function instanceId(inspId, itemId, seq, round) {
  return 'defect_' + _diClean(inspId) + '_' + _diClean(itemId) + '_' + seq + '_r' + (round || 1);
}

function isInstanceDeleted(inst) {
  return !!(inst && inst.deletedAt);
}

// Visible (non-deleted) instances, ordered by seq ascending.
function visibleInstances(instances) {
  return (instances || [])
    .filter(function (x) { return !isInstanceDeleted(x); })
    .slice()
    .sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
}

// Next seq = max seq across ALL instances (incl. deleted) + 1.
// Counting deleted ones guarantees a re-add never reuses a hidden id.
function nextInstanceSeq(instances) {
  return (instances || []).reduce(function (m, x) {
    return Math.max(m, x && x.seq || 0);
  }, 0) + 1;
}

// Build a new instance (sub-defect) for a group. Deterministic id:
// calling twice on the SAME (unchanged) array yields the same seq+id,
// so an un-persisted retry is idempotent.
function makeInstance(inspId, itemId, round, instances, payload) {
  var seq = nextInstanceSeq(instances);
  var base = {
    id: instanceId(inspId, itemId, seq, round),
    groupKey: instanceGroupKey(inspId, itemId, round),
    inspId: inspId,
    itemId: itemId,
    round: round || 1,
    seq: seq,
    // Phase 1 (2026-06-03) — per-point photos (A1). Each sub-instance carries
    // its OWN photo metadata array (no cap). Only metadata is stored here
    // (photoId + https cloud URL); never base64 — same rule as item photos —
    // so even many photos stay well under the Firestore 1 MiB doc limit.
    photos: [],
    deletedAt: null
  };
  if (payload) {
    for (var k in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, k)) base[k] = payload[k];
    }
  }
  return base;
}

// Soft-delete (keeps the record for audit). `now` = millis/ISO from caller.
function softRemoveInstance(inst, now) {
  var out = {};
  for (var k in inst) { if (Object.prototype.hasOwnProperty.call(inst, k)) out[k] = inst[k]; }
  out.deletedAt = now != null ? now : Date.now();
  return out;
}

// Undo a soft-delete (called within the 6-second window by the UI).
function undoRemoveInstance(inst) {
  var out = {};
  for (var k in inst) { if (Object.prototype.hasOwnProperty.call(inst, k)) out[k] = inst[k]; }
  out.deletedAt = null;
  return out;
}

// Map id → display number "N.k" (parentIndex.position), derived from
// visible order. parentIndex is the 1-based row number of the group.
function instanceDisplayNumbers(parentIndex, instances) {
  var map = {};
  visibleInstances(instances).forEach(function (x, i) {
    map[x.id] = parentIndex + '.' + (i + 1);
  });
  return map;
}

// ── Phase 3a (Layout Plan) — plan-pin key ──────────────────────────────
// UTF-8 → lowercase hex ([0-9a-f] = Firestore-doc-id-safe). Pure + sync;
// no TextEncoder dependency (works in old WebViews too).
function _hexFrag(s) {
  s = String(s == null ? '' : s);
  var esc = encodeURIComponent(s), out = '';
  for (var i = 0; i < esc.length; i++) {
    var b;
    if (esc.charCodeAt(i) === 37) {            // '%' → next 2 chars are a UTF-8 byte
      b = parseInt(esc.substr(i + 1, 2), 16); i += 2;
    } else {
      b = esc.charCodeAt(i);                   // unescaped char = single ASCII byte
    }
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

// Deterministic, Firestore-doc-id-SAFE, COLLISION-FREE key for a pin on
// the unit plan. A pin maps to a defect point = (itemId [+ instId]).
// The plan said `item:{itemId}/instance:{instId}` but a doc id can't contain
// '/'. We HEX-encode each raw fragment (lossless/injective) — NOT _diClean,
// which was lossy: stripped chars made distinct tuples collide
//   ('a/b' vs 'ab'),  and the '__' separator could appear inside a cleaned
//   fragment ('a__inst_b' + '' vs 'a' + 'b__inst_self').
// Hex output is [0-9a-f]; the 'self' sentinel ('s','l' are non-hex) can
// never collide with an encoded instId. Distinct (itemId,instId) tuples →
// distinct keys, guaranteed. Pin docs still store itemId/instId as fields;
// the key is never parsed back.
function planPointKey(itemId, instId) {
  var item = _hexFrag(itemId);
  var inst = (instId == null || instId === '') ? 'self' : _hexFrag(instId);
  return 'item_' + item + '__inst_' + inst;
}

// Default undo window (ms) — UI shows the "เลิกทำ" toast this long.
var DEFECT_UNDO_MS = 6000;

// ── exports ──
if (typeof window !== 'undefined') {
  window.instanceGroupKey      = instanceGroupKey;
  window.instanceId            = instanceId;
  window.isInstanceDeleted     = isInstanceDeleted;
  window.visibleInstances      = visibleInstances;
  window.nextInstanceSeq       = nextInstanceSeq;
  window.makeInstance          = makeInstance;
  window.softRemoveInstance    = softRemoveInstance;
  window.undoRemoveInstance    = undoRemoveInstance;
  window.instanceDisplayNumbers = instanceDisplayNumbers;
  window.planPointKey          = planPointKey;
  window.DEFECT_UNDO_MS        = DEFECT_UNDO_MS;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    instanceGroupKey: instanceGroupKey, instanceId: instanceId,
    isInstanceDeleted: isInstanceDeleted, visibleInstances: visibleInstances,
    nextInstanceSeq: nextInstanceSeq, makeInstance: makeInstance,
    softRemoveInstance: softRemoveInstance, undoRemoveInstance: undoRemoveInstance,
    instanceDisplayNumbers: instanceDisplayNumbers, planPointKey: planPointKey,
    DEFECT_UNDO_MS: DEFECT_UNDO_MS
  };
}
