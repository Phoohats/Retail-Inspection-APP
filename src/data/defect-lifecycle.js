// ============================================================
//  Defect Lifecycle — Phase 2 (2026-05-21)
//  7-state work-item lifecycle with lazy read-shim for legacy
//  5-state docs. No backfill needed; existing docs continue to
//  read correctly while new writes use the 7-state enum.
//
//  Browser globals; loaded AFTER firestore-defects.js so we can
//  reuse updateDefectStatus + _appendAuditLog + _currentUid.
//
//  Public API:
//    normalizeStatus(rawStatus)        → '<7-state>'
//    isTerminal(rawStatus)             → boolean
//    canTransition(fromStatus, to)     → boolean
//    transitionDefect(id, to, opts?)   → updated defect (async)
//    statusLabel(rawStatus)            → Thai label
//    statusBadgeColor(rawStatus)       → { bg, fg }
//
//  Spec: docs/PHASE2_DEFECT_LIFECYCLE_SPEC.md
// ============================================================

// Locked decision #1 — 7-state enum
var STATUS_7 = ['open', 'assigned', 'in_progress', 'fixed_pending_recheck',
                'closed', 'rejected', 'accepted_with_condition'];

// Locked decision #2 — legacy 5-state → 7-state shim
var LEGACY_STATUS_MAP = {
  open:     'open',
  in_fix:   'in_progress',
  fixed:    'fixed_pending_recheck',
  verified: 'closed',
  waived:   'closed'
};

// Locked decision #7 — terminal states (carry-forward stops here)
var TERMINAL_STATES = { closed: true, accepted_with_condition: true };

// Locked decision #8 — allowed state-machine edges.
// Rejected → assigned (preserve contractor binding, not back to open).
var TRANSITIONS = {
  open:                    ['assigned', 'rejected'],
  assigned:                ['in_progress', 'rejected'],
  in_progress:             ['fixed_pending_recheck', 'rejected'],
  fixed_pending_recheck:   ['closed', 'rejected', 'accepted_with_condition'],
  closed:                  [],   // terminal
  rejected:                ['assigned'],  // re-assign to same contractor
  accepted_with_condition: []    // terminal
};

// Locked decision #5/#8 — reason length requirements
var REASON_MIN = {
  accepted_with_condition: 10,
  rejected:                5
};

function normalizeStatus(rawStatus) {
  if (!rawStatus) return 'open';
  if (STATUS_7.indexOf(rawStatus) !== -1) return rawStatus;
  return LEGACY_STATUS_MAP[rawStatus] || 'open';
}

function isTerminal(rawStatus) {
  return TERMINAL_STATES[normalizeStatus(rawStatus)] === true;
}

function canTransition(fromStatus, toStatus) {
  var from = normalizeStatus(fromStatus);
  var allowed = TRANSITIONS[from] || [];
  return allowed.indexOf(toStatus) !== -1;
}

// Apply a transition + append to statusHistory. Validates reason rules
// (locked decision #5/#8). Emits audit log entry. Returns the updated
// defect doc shape (id, status, statusHistory, priorStatus, ...).
async function transitionDefect(defectId, toStatus, opts) {
  opts = opts || {};
  var reason = opts.reason || '';
  // 1. Load current defect (uses firestore-defects.js getDefects via collection key)
  var allRows = (typeof _localGet === 'function')
    ? (_localGet(LOCAL_KEYS.DEFECTS) || {})
    : {};
  // If running in browser with Firebase live, fall back to a direct read
  if ((!allRows || Object.keys(allRows).length === 0) && typeof db !== 'undefined' && db) {
    try {
      var doc = await db.collection(COLLECTIONS.DEFECTS).doc(defectId).get();
      if (doc.exists) allRows[defectId] = doc.data();
    } catch (_) { /* swallow — proceed with empty */ }
  }
  var current = allRows[defectId];
  if (!current) {
    var notFound = new Error('transitionDefect: defect not found ' + defectId);
    notFound.reason = 'not_found';
    throw notFound;
  }

  // 2. Validate transition
  var from = normalizeStatus(current.status);
  if (!canTransition(from, toStatus)) {
    var inv = new Error('transitionDefect: invalid transition ' + from + ' → ' + toStatus);
    inv.reason = 'invalid_transition';
    inv.from = from;
    inv.to = toStatus;
    throw inv;
  }

  // 3. Validate reason length
  var minLen = REASON_MIN[toStatus] || 0;
  if (minLen > 0) {
    if (!reason) {
      var rr = new Error('transitionDefect: reason required for ' + toStatus);
      rr.reason = 'reason_required';
      throw rr;
    }
    if (reason.length < minLen) {
      var rs = new Error('transitionDefect: reason too short (need ≥ ' + minLen + ' chars)');
      rs.reason = 'reason_too_short';
      rs.minLength = minLen;
      throw rs;
    }
  }

  // 4. Build history entry
  var uid = (typeof _currentUid === 'function') ? _currentUid() : '';
  var nowIso = (typeof _serverOrIso === 'function') ? _serverOrIso() : new Date().toISOString();
  var historyEntry = {
    status:    toStatus,
    changedAt: nowIso,
    changedBy: uid,
    reason:    reason || ''
  };
  var existingHistory = Array.isArray(current.statusHistory) ? current.statusHistory.slice() : [];
  existingHistory.push(historyEntry);

  // 5. Apply update via the existing helper. Pass extras through.
  await updateDefectStatus(defectId, toStatus, {
    statusHistory: existingHistory,
    priorStatus:   from
  });

  // 6. Audit log (best effort — Phase 8 will replace with Cloud Fn trigger)
  if (typeof _appendAuditLog === 'function') {
    try {
      _appendAuditLog('defect_status_changed', {
        defectId: defectId,
        from:     from,
        to:       toStatus,
        reason:   reason || '',
        actorUid: uid
      });
    } catch (_) { /* audit best-effort */ }
  }

  // 7. Return the updated shape (synth — read-after-write is more
  //    consistent than relying on the helper's return)
  return Object.assign({}, current, {
    status:        toStatus,
    statusHistory: existingHistory,
    priorStatus:   from,
    updatedAt:     nowIso,
    updatedBy:     uid
  });
}

// Thai-language label per status. Used by defect cards + filter chips.
function statusLabel(rawStatus) {
  var labels = {
    open:                    'เปิดเรื่อง',
    assigned:                'มอบหมายแล้ว',
    in_progress:             'กำลังแก้ไข',
    fixed_pending_recheck:   'รอตรวจซ้ำ',
    closed:                  'ปิดเรื่อง',
    rejected:                'ถูกตีกลับ',
    accepted_with_condition: 'รับโดยมีเงื่อนไข'
  };
  return labels[normalizeStatus(rawStatus)] || rawStatus;
}

// Badge colors for the 7-state chips. Distinct enough that an
// inspector can scan a defect list and triage by color alone.
function statusBadgeColor(rawStatus) {
  var palette = {
    open:                    { bg: '#fee2e2', fg: '#991b1b' },
    assigned:                { bg: '#dbeafe', fg: '#1e40af' },
    in_progress:             { bg: '#fef3c7', fg: '#92400e' },
    fixed_pending_recheck:   { bg: '#e0e7ff', fg: '#3730a3' },
    closed:                  { bg: '#dcfce7', fg: '#15803d' },
    rejected:                { bg: '#fce7f3', fg: '#9f1239' },
    accepted_with_condition: { bg: '#f3e8ff', fg: '#6b21a8' }
  };
  return palette[normalizeStatus(rawStatus)] || palette.open;
}

// Expose to browser globals (matches firestore.js + round-lifecycle.js pattern)
if (typeof window !== 'undefined') {
  window.normalizeStatus    = normalizeStatus;
  window.isTerminal         = isTerminal;
  window.canTransition      = canTransition;
  window.transitionDefect   = transitionDefect;
  window.statusLabel        = statusLabel;
  window.statusBadgeColor   = statusBadgeColor;
  window.DEFECT_STATUS_7    = STATUS_7;
  window.DEFECT_TRANSITIONS = TRANSITIONS;
}
