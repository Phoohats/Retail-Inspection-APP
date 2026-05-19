// ============================================================
//  Units — getUnits / saveUnit / archiveUnit / updateUnitStatus / watchUnits
//  Extracted from src/data/firestore.js on 2026-05-19 as part of
//  Phase 2 module split. All globals (constants, helpers, normalizers,
//  COLLECTIONS, LOCAL_KEYS, db, _queueWithTimeout, _now, _uid,
//  _localGet/_localSet, _currentUid, _serverOrIso, _appendAuditLog,
//  _normalizeInspection/_normalizeUnit, USE_FIREBASE, etc.) are
//  defined in firestore.js — load AFTER firestore.js.
// ============================================================

// ------------------------------------------------------------
// Units
// ------------------------------------------------------------

async function getUnits() {
  if (USE_FIREBASE && db) {
    try {
      // Use simple .get() (no where+orderBy) to avoid composite-index requirement.
      // Filter and sort in JS — fine for typical retail unit counts (<500).
      // 8 s inner cap — same reason as the write timeouts; a hung Firestore
      // .get() in LINE WebView used to leave the index page on "Loading..."
      // forever.
      const snap = await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).get(),
        8000,
        'units list read'
      );
      const firestoreUnits = snap.docs
        .map(d => _normalizeUnit({ id: d.id, ...d.data() }))
        .filter(u => !u.isArchived)
        .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));

      // ── Auto-migration: push any localStorage units not yet in Firestore ──
      // Runs silently on every device; deduplicates by unit id so multiple
      // devices can migrate concurrently without creating duplicates.
      const localRaw = _localGet(LOCAL_KEYS.UNITS);
      if (Array.isArray(localRaw) && localRaw.length > 0) {
        const fsIds = new Set(snap.docs.map(d => d.id));
        const toMigrate = localRaw.filter(u => u.id && !fsIds.has(u.id));
        if (toMigrate.length > 0) {
          console.info('getUnits: migrating', toMigrate.length, 'local unit(s) → Firestore');
          await Promise.all(toMigrate.map(u => saveUnit(u)));
          // Return merged list so caller sees all units immediately
          const migrated = toMigrate.map(_normalizeUnit).filter(u => !u.isArchived);
          return [...firestoreUnits, ...migrated]
            .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));
        }
      }

      return firestoreUnits;
    } catch (e) { console.warn('getUnits Firebase failed:', e.message); }
  }

  // ── localStorage fallback (Firebase not configured or query failed) ────
  let units = _localGet(LOCAL_KEYS.UNITS);
  // Guard: treat non-array (corrupted/legacy object format) same as null → re-seed
  if (!Array.isArray(units)) {
    units = (_localGet(LOCAL_KEYS.LEGACY_ROOMS) || []).map(_migrateLegacyRoom);
    _localSet(LOCAL_KEYS.UNITS, units);
  }
  return units.filter(u => !u.isArchived).map(_normalizeUnit);
}

async function getUnitById(unitId) {
  if (!unitId) return null;
  if (USE_FIREBASE && db) {
    try {
      const doc = await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(unitId).get(),
        8000,
        'unit read'
      );
      return doc.exists ? _normalizeUnit({ id: doc.id, ...doc.data() }) : null;
    } catch (e) { console.warn('getUnitById:', e.message); }
  }
  return (await getUnits()).find(u => u.id === unitId) || null;
}

async function saveUnit(unit) {
  const id = unit.id || _uid('unit');
  const data = _normalizeUnit({
    ...unit,
    id,
    projectId: unit.projectId || _projectIdFromName(unit.project || unit.projectName),
    projectName: unit.projectName || unit.project || 'Default Project',
    status: unit.status || 'pending',
    currentRound: Number(unit.currentRound || 0),
    latestInspectionId: unit.latestInspectionId || '',
    isArchived: Boolean(unit.isArchived),
    createdAt: unit.createdAt || _serverOrIso(),
    updatedAt: _serverOrIso()
  });

  if (USE_FIREBASE && db) {
    try {
      const { id: _id, project, ...writeData } = data;
      // Same per-write 10 s cap as saveInspection — prevents Add Room
      // button hanging at "กำลังบันทึก..." forever when Firestore is
      // unresponsive (LINE WebView / restricted network).
      await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(id).set(writeData, { merge: true }),
        10000,
        'unit write'
      );
      await _queueWithTimeout(
        _ensureProject(writeData.projectId, writeData.projectName),
        8000,
        'project ensure'
      );
      return data;
    } catch (e) { console.warn('saveUnit:', e.message); }
  }

  const rawUnits = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawUnits) ? rawUnits : [];
  const idx = units.findIndex(u => u.id === id);
  if (idx >= 0) units[idx] = data; else units.push(data);
  _localSet(LOCAL_KEYS.UNITS, units);
  _upsertLocalProject(data.projectId, data.projectName);
  return data;
}

async function archiveUnit(unitId, reason = 'Archived from UI') {
  if (USE_FIREBASE && db) {
    try {
      await db.collection(COLLECTIONS.UNITS).doc(unitId).set({
        isArchived: true,
        archivedAt: _serverOrIso(),
        archivedBy: _currentUid(),
        archiveReason: reason,
        updatedBy: _currentUid(),
        updatedAt: _serverOrIso()
      }, { merge: true });
      return;
    } catch (e) { console.warn('archiveUnit:', e.message); }
  }
  const rawU = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawU) ? rawU : [];
  const unit = units.find(u => u.id === unitId);
  if (unit) {
    unit.isArchived = true;
    unit.archivedAt = _now();
    unit.archivedBy = _currentUid();
    unit.archiveReason = reason;
    unit.updatedAt = _now();
  }
  _localSet(LOCAL_KEYS.UNITS, units);
}

async function updateUnitStatus(unitId, status, extras = {}, opts = {}) {
  // opts.strict — when true, throw on Firebase write failure instead of
  // silently writing only to localStorage. Submit/Commit paths use strict
  // mode so a unit-status write failure cannot be reported as success.
  // opts.timeoutMs — explicit override; otherwise strict gets 30 s,
  // non-strict gets 10 s. updateUnitStatus is a small patch (no items
  // array) so it doesn't need the full 60 s that the big inspection
  // doc gets — but it still needs more than 10 s on a slow LINE
  // WebView ACK to avoid spuriously failing the submit flow.
  const strict = Boolean(opts.strict);
  const timeoutMs = Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : (strict ? 30000 : 10000);
  const patch = {
    status,
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso(),
    ...extras
  };
  if (USE_FIREBASE && db) {
    try {
      await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(unitId).set(patch, { merge: true }),
        timeoutMs,
        'unit status write'
      );
      return;
    } catch (e) {
      console.warn('updateUnitStatus:', e.message);
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'updateUnitStatus',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      if (strict) throw e;
    }
  }
  const rawUS = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawUS) ? rawUS : [];
  const unit = units.find(u => u.id === unitId);
  if (unit) Object.assign(unit, patch, { updatedAt: _now() });
  _localSet(LOCAL_KEYS.UNITS, units);
}

function watchUnits(callback) {
  if (USE_FIREBASE && db) {
    // Simple collection snapshot — no composite index required.
    // Filter isArchived and sort by unitNumber in the callback.
    return db.collection(COLLECTIONS.UNITS)
      .onSnapshot(snap => {
        const units = snap.docs
          .map(d => _normalizeUnit({ id: d.id, ...d.data() }))
          .filter(u => !u.isArchived)
          .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));
        callback(units);
      }, err => console.warn('watchUnits:', err.message));
  }
  getUnits().then(callback);
  return () => {};
}
